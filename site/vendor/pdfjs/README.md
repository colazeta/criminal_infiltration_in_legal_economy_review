# PDF.js

Mozilla PDF.js, Apache 2.0. The archive serves the unmodified legacy modules from the official npm package `pdfjs-dist@6.5.438`. Both modules are loaded locally on demand. No PDF is bundled.

To reproduce, fetch the exact [npm distribution](https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz) and verify its SHA-512 in base64 before extracting.

```
vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==
```

Copy `package/LICENSE`, `package/legacy/build/pdf.min.mjs` and `package/legacy/build/pdf.worker.min.mjs` here. Update both module checksums together in the reader tests when upgrading and review upstream security advisories. Verify the served files and the text and page controls with a multi-page document after each update.
