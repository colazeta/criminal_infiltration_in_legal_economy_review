"""Rebuild the static Equal Earth basemap from the pinned Natural Earth zip.

Download SOURCE['url'] once and pass the zip path as the sole argument.
Reproduction environment: geopandas 1.2.1, pyogrio 0.13.0, pyproj 3.8.0,
shapely 2.2.0 with GEOS 3.14.1. No GIS runtime or network access on Pages.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from zipfile import ZipFile

DESTINATION = Path(__file__).resolve().parents[2] / 'site' / 'atlas-world.json'
DATASET = 'ne_10m_admin_0_map_units'
SOURCE = {
    'name': 'Natural Earth · Admin 0 – Map units · 1:10m',
    'version': '5.1.1',
    'url': f'https://naturalearth.s3.amazonaws.com/5.1.1/10m_cultural/{DATASET}.zip',
    'licence': 'Public domain',
    'licenceUrl': 'https://www.naturalearthdata.com/about/terms-of-use/',
    'sha256': '45bebe2aaf8bf42b9daf4428594925bcb11eabd32fe9dc6e0acf681438053eb5',
}
WIDTH, HEIGHT = 1050, 500


def svg_path(shape):
    def ring(poly):
        def number(n):
            return f'{n:.3f}'.rstrip('0').rstrip('.')
        points = [f'{number(x)},{number(y)}' for x, y in list(poly.coords)[:-1]]
        return 'M' + 'L'.join(points) + 'Z'
    return ring(shape.exterior) + ''.join(ring(hole) for hole in shape.interiors)


def build(zip_path):
    import geopandas as gpd
    import shapely

    if sha256(zip_path.read_bytes()).hexdigest() != SOURCE['sha256']:
        raise ValueError('Natural Earth archive checksum mismatch')
    with ZipFile(zip_path) as z:
        if z.read(f'{DATASET}.VERSION.txt').decode().strip() != SOURCE['version']:
            raise ValueError('Unexpected basemap version')
    frame = gpd.read_file('zip://' + str(zip_path.resolve()), columns=['ISO_A2_EH'])
    # Follow the source's map units, keeping the conventional XK code. The
    # unassigned units and UNDOF zone have a neutral, non-interactive outline.
    frame = frame.loc[frame.ISO_A2_EH != 'AQ'].to_crs(8857)
    frame['code'] = frame.ISO_A2_EH.replace({'-99': '', 'XD': ''})
    frame.geometry = frame.geometry.make_valid()
    frame = frame.dissolve(by='code', sort=True)
    left, bottom, right, top = frame.total_bounds
    scale = min((WIDTH - 16) / (right - left), (HEIGHT - 16) / (top - bottom))
    dx = (WIDTH - (left + right) * scale) / 2
    dy = (HEIGHT + (top + bottom) * scale) / 2
    shapes = frame.geometry.affine_transform([scale, 0, 0, -scale, dx, dy])
    if not shapely.coverage_is_valid(shapes.values):
        raise ValueError('Invalid source coverage')
    # Simplify shared borders together. A 0.001-unit precision grid encodes
    # identical vertices identically across neighbouring countries.
    shapes = shapely.coverage_simplify(shapes.values, tolerance=.32)
    shapes = shapely.set_precision(shapes, grid_size=.001)
    output = {'schemaVersion': 1, 'viewBox': f'0 0 {WIDTH} {HEIGHT}', 'projection': 'Equal Earth',
              'source': SOURCE, 'neutralPath': '', 'countries': []}
    for code, shape in zip(frame.index, shapes, strict=True):
        parts = sorted(shapely.get_parts(shape), key=lambda geom: -geom.area)
        if not parts or parts[0].is_empty:
            raise ValueError(f'Empty cartographic unit {code}')
        # Always retain the largest island, even for the smallest territories.
        path = ''.join(svg_path(part) for i, part in enumerate(parts) if i == 0 or part.area >= .025)
        if not code:
            output['neutralPath'] = path
            continue
        mainland = parts[0]
        anchor = mainland.centroid
        if not mainland.contains(anchor) or mainland.boundary.distance(anchor) < .15:
            pole = shapely.maximum_inscribed_circle(mainland, tolerance=.005)
            anchor = shapely.Point(pole.coords[0])
        x, y = round(anchor.x, 4), round(anchor.y, 4)
        if not mainland.contains(shapely.Point(x, y)):
            raise ValueError(f'Invalid anchor {code}')
        output['countries'].append({'iso': code, 'd': path, 'x': x, 'y': y})
    return output


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    data = build(parser.parse_args().archive)
    DESTINATION.write_text(json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
