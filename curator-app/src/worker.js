import {servePublicTaxonomy} from "./taxonomy-decisions.js";
import { PUBLIC_ANNOTATIONS_PATH, servePublicAnnotations } from "./public-annotations.js";
import {servePublicAssets} from "./enrichment-assets.js";
import { PUBLIC_RESEARCH_PATH, servePublicResearch } from "./public-paper-research.js";
"use strict";

import { DurableObject } from "cloudflare:workers";

import { handleEnrichmentRequest } from "./enrichment.js";
import { handleFreeWebSearchRequest } from "./free-web-search.js";
import { budgetFor } from "./provider-budget.js";
import { handleProviderReadinessRequest } from "./provider-readiness.js";
import { handleResolvedAbstractRequest } from "./resolved-abstract.js";
import { superviseDays, consumeDays } from "./daily-runner.js";
import { handleV2 } from "./review-v2.js";
import { runEnrichment, handlePaperEnrichment } from "./paper-enrichment.js";
import { EnrichmentStoreCore, enrichmentStore } from "./enrichment-store.js";
import { isActiveArchiveIssue } from "./archive-cycle.js";
import worker, { SubmissionCoordinatorCore, authenticateCuratorRequest } from "./index.js";

const CURATOR_COMPONENT_ASSETS = new Set([
  "/curator-guided.js",
  "/curator-consensus.js",
  "/curator-assisted-resolution.js",
  "/curator-reading.js",
  "/curator-reading.css",
  "/curator-queue.js",
  "/curator-queue.css",
  "/curator-resolved-link.js",
]);

const CANDIDATE_ISSUE_CACHE_MS = 2 * 60 * 1000;
const candidateIssueCache = new Map();
const candidateIssueInFlight = new Map();

function componentLoaderSource() {
  return `\n(() => {\n  function load(src, marker) {\n    if (document.querySelector('script[data-' + marker + '=\"true\"]')) return;\n    const script = document.createElement(\"script\");\n    script.src = src;\n    script.async = false;\n    script.dataset[marker.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] = \"true\";\n    document.head.append(script);\n  }\n  load(\"./curator-consensus.js\", \"curator-consensus\");\n  load(\"./curator-assisted-resolution.js\", \"curator-assisted-resolution\");\n  load(\"./curator-reading.js\", \"curator-reading\");\n  load(\"./curator-queue.js\", \"curator-queue\");\n  load(\"./curator-resolved-link.js\", \"curator-resolved-link\");\n  load(\"./curator-guided.js\", \"curator-guided\");\n})();\n`;
}

async function serveCuratorComponentAsset(request, env) {
  if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") {
    return new Response("Asset non disponibile.", { status: 503 });
  }
  const response = await env.ASSETS.fetch(request);
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-cache");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function enrichedConfig(request, env) {
  const response = await worker.fetch(request, env);
  if (!response.ok) return response;
  const headers = new Headers(response.headers);
  return new Response(`${await response.text()}${componentLoaderSource()}`, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function requireCuratorSession(request, env) {
  const sessionUrl = new URL("/api/session", request.url);
  const validationRequest = new Request(sessionUrl, {
    method: "GET",
    headers: request.headers,
  });
  return worker.fetch(validationRequest, env);
}

async function authenticatedEnrichment(request, env) {
  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: { code: "method_not_allowed", message: "Metodo non consentito." } }), {
      status: 405,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
  const validation = await requireCuratorSession(request, env);
  if (!validation.ok) return validation;
  return handleEnrichmentRequest(request, env);
}

function validCandidateId(value) {
  return /^[A-Z0-9][A-Z0-9-]{2,59}$/.test(String(value || ""));
}

function cleanRetrievalValue(value) {
  const clean = String(value || "")
    .replace(/^<|>$/g, "")
    .replace(/^`|`$/g, "")
    .replace(/\*\*/g, "")
    .trim();
  return /^not resolved$/i.test(clean) ? "" : clean;
}

function safeHttpsUrl(value) {
  const clean = cleanRetrievalValue(value);
  if (!clean) return "";
  try {
    const url = new URL(clean);
    return url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
}

function sectionSource(source, heading) {
  const start = source.indexOf(heading);
  if (start < 0) return "";
  const remainder = source.slice(start + heading.length).replace(/^\s*\n/, "");
  const nextHeading = remainder.search(/^##\s/m);
  return (nextHeading >= 0 ? remainder.slice(0, nextHeading) : remainder).trim();
}

function parseMechanicalSection(source, heading) {
  const section = sectionSource(source, heading);
  if (!section) return {};
  const fields = {};
  for (const line of section.split("\n")) {
    const match = line.match(/^- ([^:]+):\s*(.*)$/);
    if (match) fields[match[1].trim()] = cleanRetrievalValue(match[2]);
  }
  return fields;
}

function parseReviewSupport(source) {
  const aid = parseMechanicalSection(source, "## Reading aid — preparatory");
  const guidanceSection = sectionSource(source, "## Review guidance — preparatory");
  const guidance = guidanceSection ? parseMechanicalSection(source, "## Review guidance — preparatory") : {};
  const approach = guidanceSection.match(/\*\*How to approach this record:\*\*\s*(.+?)(?=\n\n|$)/s)?.[1] || "";
  if (approach) guidance.approach = cleanRetrievalValue(approach.replace(/\s+/g, " "));
  return {
    aid: Object.keys(aid).length ? aid : null,
    guidance: Object.keys(guidance).length ? guidance : null,
  };
}

function parseRetrievalCoverage(body, candidateId) {
  const source = String(body || "");
  if (!source.includes(`<!-- curator-candidate:${candidateId} -->`)) return null;
  const fields = parseMechanicalSection(source, "## Retrieval coverage — mechanical");
  if (!Object.keys(fields).length) return null;
  const access = parseMechanicalSection(source, "## Access status — mechanical");
  const abstractCoverage = parseMechanicalSection(source, "## Abstract coverage — mechanical");
  const reviewSupport = parseReviewSupport(source);
  const assistedResolution = parseMechanicalSection(source, "## Abstract resolution — assisted");
  return {
    candidateId,
    resolutionStatus: fields["Resolution status"] || "",
    bestUrl: safeHttpsUrl(fields["Best URL"]),
    bestUrlKind: fields["Best URL kind"] || "",
    fullTextUrl: safeHttpsUrl(fields["Direct full text"]),
    openAccessUrl: safeHttpsUrl(fields["Open-access location"]),
    landingUrl: safeHttpsUrl(fields["Landing page"]),
    doiUrl: safeHttpsUrl(fields["DOI URL"]),
    resolutionSources: fields["Resolver sources"] || "",
    matchMethod: fields["Match method"] || "",
    matchConfidence: fields["Match confidence"] || "",
    checkedAt: fields["Last checked"] || "",
    accessStatus: access["Access status"] || "",
    accessKind: access["Access kind"] || "",
    accessUrl: safeHttpsUrl(access["Access URL"]),
    accessEvidenceSource: access["Evidence source"] || "",
    accessEvidenceDetail: access["Evidence detail"] || "",
    accessCheckedAt: access["Last checked"] || "",
    abstractCoverageStatus: abstractCoverage["Coverage status"] || "",
    abstractSource: abstractCoverage["Abstract source"] || "",
    abstractArticleUrl: safeHttpsUrl(abstractCoverage["Article URL"]),
    abstractMatchType: abstractCoverage["Match type"] || "",
    abstractCheckedAt: abstractCoverage["Last checked"] || "",
    reviewSupport,
    assistedResolution: Object.keys(assistedResolution).length ? assistedResolution : null,
  };
}

async function fetchWithTimeout(input, init = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCandidateIssue(env, issueNumber) {
  const key = `${env.GITHUB_REPOSITORY}#${issueNumber}`;
  const cached = candidateIssueCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.issue;
  if (candidateIssueInFlight.has(key)) return candidateIssueInFlight.get(key);

  const promise = (async () => {
    const upstream = await fetchWithTimeout(
      `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/issues/${issueNumber}`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "criminal-infiltration-curator-retrieval",
          "X-GitHub-Api-Version": "2022-11-28",
        },
      },
    );
    if (!upstream.ok) throw new Error(`github_issue_${upstream.status}`);
    const issue = await upstream.json();
    candidateIssueCache.set(key, { issue, expiresAt: Date.now() + CANDIDATE_ISSUE_CACHE_MS });
    return issue;
  })();
  candidateIssueInFlight.set(key, promise);
  try {
    return await promise;
  } finally {
    candidateIssueInFlight.delete(key);
  }
}

async function authenticatedRetrieval(request, env) {
  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: { code: "method_not_allowed", message: "Metodo non consentito." } }), {
      status: 405,
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" },
    });
  }
  const validation = await requireCuratorSession(request, env);
  if (!validation.ok) return validation;

  const url = new URL(request.url);
  const candidateId = String(url.searchParams.get("candidate") || "").trim();
  const issueNumber = Number(url.searchParams.get("issue"));
  if (!validCandidateId(candidateId) || !Number.isInteger(issueNumber) || issueNumber <= 0) {
    return new Response(JSON.stringify({ error: { code: "invalid_retrieval_target", message: "Scheda di retrieval non valida." } }), {
      status: 400,
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" },
    });
  }

  let issue;
  try {
    issue = await fetchCandidateIssue(env, issueNumber);
  } catch {
    return new Response(JSON.stringify({ error: { code: "retrieval_record_unavailable", message: "Il record di retrieval non è disponibile." } }), {
      status: 502,
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" },
    });
  }
  if (!isActiveArchiveIssue(issue)) {
    return new Response(JSON.stringify({ error: { code: "retired_archive", message: "Questa scheda appartiene allo storico precedente al reset." } }), { status: 410, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  const retrieval = parseRetrievalCoverage(issue?.body, candidateId);
  if (!retrieval) {
    return new Response(JSON.stringify({ error: { code: "retrieval_record_missing", message: "La copertura di retrieval non è ancora materializzata." } }), {
      status: 404,
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" },
    });
  }
  return new Response(JSON.stringify(retrieval), {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function authenticatedResolvedAbstract(request, env) {
  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: { code: "method_not_allowed", message: "Metodo non consentito." } }), {
      status: 405,
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" },
    });
  }
  const retrievalResponse = await authenticatedRetrieval(request, env);
  if (!retrievalResponse.ok) return retrievalResponse;
  const retrieval = await retrievalResponse.json();
  return handleResolvedAbstractRequest(request, retrieval);
}

async function authenticatedFreeWebSearch(request, env) {
  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: { code: "method_not_allowed", message: "Metodo non consentito." } }), {
      status: 405,
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" },
    });
  }
  const retrievalResponse = await authenticatedRetrieval(request, env);
  if (!retrievalResponse.ok) return retrievalResponse;
  const retrieval = await retrievalResponse.json();
  return handleFreeWebSearchRequest(request, env, retrieval);
}

async function authenticatedProviderReadiness(request, env) {
  if (request.method !== "GET") {
    return new Response(JSON.stringify({ error: { code: "method_not_allowed", message: "Metodo non consentito." } }), {
      status: 405,
      headers: { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" },
    });
  }
  const validation = await requireCuratorSession(request, env);
  if (!validation.ok) return validation;
  return handleProviderReadinessRequest(request, env);
}

export class SubmissionCoordinator extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.core = new SubmissionCoordinatorCore(ctx, env);
    this.providerBudgetUsage = {};
    this.providerBudgetLoaded = false;
    this.providerBudgetLoadPromise = null;
  }

  async loadProviderBudget() {
    if (this.providerBudgetLoaded) return;
    if (!this.providerBudgetLoadPromise) {
      this.providerBudgetLoadPromise = this.ctx.storage.get("providerBudgetUsage");
    }
    const stored = await this.providerBudgetLoadPromise;
    if (!this.providerBudgetLoaded) {
      this.providerBudgetUsage = stored && typeof stored === "object" ? stored : {};
      this.providerBudgetLoaded = true;
    }
  }

  async reserveProviderBudget(request) {
    await this.loadProviderBudget();
    let payload = {};
    try {
      payload = await request.json();
    } catch {
      return Response.json({ error: { code: "invalid_budget_request" } }, { status: 400 });
    }
    const provider = String(payload.provider || "");
    const budget = budgetFor(provider);
    if (!budget) {
      return Response.json({ error: { code: "provider_budget_unknown" } }, { status: 400 });
    }
    const used = Number(this.providerBudgetUsage[provider] || 0);
    if (used >= budget.maxRequests) {
      return Response.json({
        allowed: false,
        provider,
        used,
        limit: budget.maxRequests,
        remaining: 0,
        error: { code: "provider_project_budget_exhausted" },
      }, { status: 429 });
    }
    const next = used + 1;
    this.providerBudgetUsage = { ...this.providerBudgetUsage, [provider]: next };
    await this.ctx.storage.put("providerBudgetUsage", this.providerBudgetUsage);
    return Response.json({
      allowed: true,
      provider,
      used: next,
      limit: budget.maxRequests,
      remaining: Math.max(0, budget.maxRequests - next),
    });
  }

  async providerBudgetStatus() {
    await this.loadProviderBudget();
    return Response.json({ usage: this.providerBudgetUsage });
  }

  fetch(request) {
    const url = new URL(request.url);
    if (
      request.method === "POST" &&
      url.origin === "https://submission.internal" &&
      url.pathname === "/provider-budget"
    ) {
      return this.reserveProviderBudget(request);
    }
    if (
      request.method === "GET" &&
      url.origin === "https://submission.internal" &&
      url.pathname === "/provider-budget-status"
    ) {
      return this.providerBudgetStatus();
    }
    return this.core.fetch(request);
  }
}

export class PaperEnrichmentStore extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.core = new EnrichmentStoreCore(ctx, env); }
  fetch(request) { return this.core.fetch(request); }
  alarm() { return this.core.alarm(); }
}

export default {
  async scheduled(controller, env) {
    // Independent outcomes: a disabled/failed discovery runner cannot suppress enrichment.
    const outcomes = await Promise.allSettled([
      superviseDays(env, controller.scheduledTime),
      enrichmentStore(env) ? enrichmentStore(env).fetch(new Request("https://enrichment.internal/tick")) : runEnrichment(env, { now: controller.scheduledTime }),
    ]);
    if (outcomes.some(o => o.status === "rejected" || (o.value instanceof Response && !o.value.ok))) throw new Error("scheduled_component_failed");
    return outcomes.map(o => o.value);
  },
  async queue(batch, env) { return consumeDays(batch, env); },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/version" && request.method === "GET") return Response.json({ commit: env.DEPLOY_COMMIT || null, ontology: "0.4.3" }, { headers: { "Cache-Control": "no-store" } });
    if (url.pathname === "/api/public-paper-assets") return servePublicAssets(request,enrichmentStore(env));
    if (url.pathname === "/api/public-taxonomy") return servePublicTaxonomy(request,enrichmentStore(env));
    if (url.pathname === PUBLIC_ANNOTATIONS_PATH) return servePublicAnnotations(request,enrichmentStore(env));
    if (url.pathname === PUBLIC_RESEARCH_PATH) return servePublicResearch(request,enrichmentStore(env));
    if (url.pathname === "/api/paper-enrichment-machine") {
      const store=enrichmentStore(env);
      if (!store) return Response.json({error_code:"private_storage_required"},{status:503,headers:{"Cache-Control":"no-store"}});
      return store.fetch(new Request("https://enrichment.internal/machine",request));
    }
    if (url.pathname.startsWith("/api/paper-enrichment/")) {
      try {
        const session=await authenticateCuratorRequest(request,env),store=enrichmentStore(env);
        if(store){if(session?.login!==env.CURATOR_LOGIN)return Response.json({error_code:"authentication_required"},{status:401});return store.fetch(request)}
        return await handlePaperEnrichment(request,env,session);
      }
      catch (error) { return Response.json({ error: { code: error.code || "authentication_required" } }, { status: error.status || 401, headers: { "Cache-Control": "no-store" } }); }
    }
    if (url.pathname.startsWith("/api/v2/")) {
      try { return await handleV2(request, env, await authenticateCuratorRequest(request, env)); }
      catch (error) { return Response.json({ error: { code: error.code || "authentication_required" } }, { status: error.status || 401, headers: { "Cache-Control": "no-store" } }); }
    }
    if (["/index.html", "/aml.html", "/stats.html", "/model.html"].includes(url.pathname)) {
      const base = "https://colazeta.github.io/criminal_infiltration_in_legal_economy_review/";
      return Response.redirect(new URL(url.pathname.slice(1), base).href, 302);
    }
    if (request.method === "GET" && CURATOR_COMPONENT_ASSETS.has(url.pathname)) {
      return serveCuratorComponentAsset(request, env);
    }
    if (url.pathname === "/curator-config.js" && request.method === "GET") {
      return enrichedConfig(request, env);
    }
    if (url.pathname === "/api/enrichment") {
      return authenticatedEnrichment(request, env);
    }
    if (url.pathname === "/api/retrieval") {
      return authenticatedRetrieval(request, env);
    }
    if (url.pathname === "/api/resolved-abstract") {
      return authenticatedResolvedAbstract(request, env);
    }
    if (url.pathname === "/api/free-web-search") {
      return authenticatedFreeWebSearch(request, env);
    }
    if (url.pathname === "/api/web-provider-status") {
      return authenticatedProviderReadiness(request, env);
    }
    return worker.fetch(request, env);
  },
};
