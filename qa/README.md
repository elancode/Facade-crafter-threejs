# Tokyo visual checks

Run `npm ci` and `npm run dev -- --host 127.0.0.1` in the project root. In a second terminal with Python Playwright installed, run

```sh
python qa/views.py /tmp/tokyo-day
python qa/views.py /tmp/tokyo-dusk --unsigned
```

Set CHROMIUM to a Chromium executable if it is outside PATH. The script uses the app's quick starts, seed field, sign checkbox and camera API. It hides overlay controls and disables postprocessing for reproducible views. It reports failed requests and raises on uncaught page exceptions. Review the images manually before accepting changes.

| Set | Image index | Business or building | Seed | Views |
| --- | --- | --- | --- | --- |
| Morning | 0 | Ramen | 48291 | Street, right |
| Morning | 1 | Sushi | 91 | Street, right |
| Morning | 2 | Izakaya | 831 | Street, right |
| Morning | 3 | Ramen without signs | 721 | Street, right |
| Dusk without signs | 0 | Sushi | 715 | Left, whole building |
| Dusk without signs | 1 | Izakaya | 89 | Left, whole building |
| Dusk without signs | 2 | Ramen | 582 | Left, whole building |
| Dusk | apartment | Apartment, 9 m wide, 4 floors, no business | 582 | Whole building |

Check whether the business is still apparent in the unsigned set. Look for clipped text, objects blocking the entry, gaps under posts, balconies across windows without access and repeated service equipment. Compare both entrance orientations and inspect the roofline at the setback. These renders do not validate collision, GPU performance or arbitrary edited massing.

## Reference locations

- [Itabashi ramen counter and red entrance curtain](https://ameblo.jp/reirulina/entry-12796791305.html)
- [Sushi Yuu Haruka in Okachimachi](https://prtimes.jp/main/html/rd/p/000000014.000022658.html)
- [Toro Kichi in Yushima](https://tabelog.com/tokyo/A1311/A131101/13273467/dtlphotolst/smp2/)
- [Residential balconies over shops in Ota](https://www.hoku-tan.jp/shakuchi/)

## Geometry checks

Run `node qa/geometry.mjs` to build 32 configurations twice with stand-in materials. The test checks for finite attributes, repeatable geometry, nonempty meshes and correct inclusion of fascia and curtain meshes. Counts include the ground plane and street. They exclude shadow passes and do not measure frame time.

## Ground floors and neon

Run `node qa/frontage.mjs` for the frontage allocation and hotel geometry suites.
Run `python qa/hotel.py /tmp/hotel` with the same browser setup as above. Inspect the full building and entrance views, the separate ramen bay, the Tokyo sign in daylight and evening, both storefronts, and the Chinatown sign after returning to a standalone hotel. The browser test checks that the business control disappears on returning to a standalone hotel.

The hotel quick start produces a 14 m frontage. A lobby plus one store needs 8 m, and a lobby plus two stores needs 12 m. The sign height is a requested maximum. Shorter façades limit the rendered height to suit the mounting position.

## Regional neon

Run `python qa/regional.py /tmp/regional` with the browser setup above. The script selects Regional, cycles through all building choices in Paris, SoHo and Tokyo, and captures the evening WebGL canvas for each case. Transparent pixels appear black in the JPEG captures. The script verifies that switching from a single-story type preserves the floor count for the next building. Inspect the labels, sign mounts, and placement relative to doors and windows.

Use `node qa/frontage.mjs` for all 360 combinations of building type, city, neon mode and color setting. Regional uses the Paris, Western and Tokyo designs respectively. The primary tenant supplies the sign text when present, otherwise the building type supplies it. Each manual design can be used independently of the city.

## Retail interiors

Run `node qa/retail.mjs` to check fixture geometry for eight businesses across five footprints and two seeds. The test excludes the shell and signs, checks bounds and finite coordinates, compares repeat runs and requires a distinct mesh digest per business.

Start `npm run dev -- --port 5188` and run `python qa/retail.py /tmp/retail` with Playwright and Chromium. Inspect each oblique indoor view without signage alongside the street view for clear entrances and recognizable merchandise. The [comparison sheets](../docs/screenshots/retail) use the default seed in Tokyo with postprocessing disabled.

Set `RANDOM_NEON=1` when running `qa/regional.py` to enable random colors and check each reroll. Eight two-color palettes cycle in seeded order. The first color drives both lettering glow and the nearby point light. The second drives the trim or Western arrow. Disable Random colors to restore the original design. See [regional comparison sheets](../docs/screenshots/neon).

## Preview controls

With Vite running on port 5188, run `python qa/weather.py /tmp/weather` and `python qa/lettering.py /tmp/signs`. Both use Playwright and accept a Chromium executable path via CHROMIUM. The first test disables graphics to verify the recovery screen, then enables SwiftShader to compare weather and time on a fixed building. The second captures three custom sign formats and regional residential lettering. See the [rendered controls](../docs/screenshots/controls).
