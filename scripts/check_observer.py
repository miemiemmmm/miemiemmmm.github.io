"""Browser smoke test. Run with Playwright and Chromium against a local preview."""
import json
import math
import statistics
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright


def counts(frames, point, radius):
    """Reference calculation independent of the demo's grid traversal."""
    return [
        sum(math.dist(frame[i:i + 3], point) <= radius for i in range(0, len(frame), 3))
        for frame in frames
    ]


def check(page, url, frames):
    page.goto(url.rstrip('/') + '/#structure')
    find = page.locator
    find('#obs-play').wait_for()
    assert find('#obs-play').inner_text() == 'Play'
    # Drag inside the projected sphere but outside the old 20 px centre target.
    find('.obs-views').scroll_into_view_if_needed()
    box = find('.obs-handle').bounding_box()
    if page.viewport_size['width'] >= 1000:
        assert box['width'] > 60
        x = box['x'] + box['width'] / 2 + 30
        y = box['y'] + box['height'] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y - 48, steps=6)
        page.mouse.up()
        assert find('input[aria-label^="Observer Y"]').input_value() != '0'
        find('#obs-reset').click()
    for canvas in ('#obs-molecule', '#obs-field'):
        assert 'pan-y' in find(canvas).evaluate('el => getComputedStyle(el).touchAction')
    # The field pixels must stay fixed when the selection moves to an empty
    # corner. Exclude the movable DOM crosshair and readout from the comparison.
    def field_pixels():
        if find('#obs-field').evaluate('c => !!c.getContext("2d")'):
            return find('#obs-field').evaluate('c => c.toDataURL()')
        return find('#obs-field').screenshot(style='.obs-target { visibility: hidden }')

    full = field_pixels()
    find('[data-scope=one]').click()
    one = field_pixels()
    assert one != full and find('#obs-value').inner_text() == '3'
    for axis in 'XYZ':
        find(f'input[aria-label^="Observer {axis}"]').fill('8')
    assert find('#obs-value').inner_text() == '0' and field_pixels() != one
    find('[data-scope=all]').click()
    assert field_pixels() == full and find('#obs-value').inner_text() == '0'
    find('#obs-reset').click()
    for point, radius in [((1, 0, 3), 2.5), ((-3, 1, -2), 1), ((0, 1, 2), 4)]:
        expected = counts(frames, point, radius)
        for axis, value in zip('XYZ', point):
            find(f'input[aria-label^="Observer {axis}"]').fill(str(value))
        find('#obs-radius').fill(str(radius))
        page.wait_for_function(
            "r => document.querySelector('.obs-radius output').value === r",
            arg=f'{radius:.1f} Å',
        )
        for mode, value in [('instant', str(expected[0])),
                            ('mean', f'{statistics.mean(expected):.2f}'),
                            ('std', f'{statistics.pstdev(expected):.2f}')]:
            find(f'[data-mode={mode}]').click()
            assert find('#obs-value').inner_text() == value, (point, radius, mode)
    field = find('#obs-field').screenshot()
    chart = find('#obs-history').evaluate('c => c.toDataURL()')
    find('#obs-shuffle').click()
    assert field == find('#obs-field').screenshot()
    assert chart != find('#obs-history').evaluate('c => c.toDataURL()')
    find('#obs-shuffle').click()
    assert chart == find('#obs-history').evaluate('c => c.toDataURL()')
    find('#obs-slice').click()
    find('#obs-field').click()
    assert find('input[aria-label^="Observer Y"]').input_value() == '0'
    find('#obs-reset').click()
    find('#obs-frame').press('End')
    assert find('#obs-value').inner_text() == str(counts(frames, (1, 0, 3), 2.5)[-1])


if __name__ == '__main__':
    data = Path(__file__).resolve().parents[1] / 'data/villin.json'
    frames = json.loads(data.read_text())['frames']
    url = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8000'
    with sync_playwright() as pw:
        for width, flag in [(1280, '--enable-unsafe-swiftshader'), (375, '--disable-webgl')]:
            browser = pw.chromium.launch(args=[flag])
            page = browser.new_page(reduced_motion='reduce', viewport={'width': width, 'height': 920})
            page.set_default_timeout(5000)
            check(page, url, frames)
            print(f'Observer checks passed at {width}px')
            browser.close()
