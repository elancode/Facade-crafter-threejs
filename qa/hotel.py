"""Run with python qa/hotel.py output_dir after npm run dev. Requires Playwright and Chromium."""

import os, sys, pathlib, shutil
from playwright.sync_api import sync_playwright

out = pathlib.Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM") or shutil.which("chromium"),
        args=["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    p = b.new_page(viewport={"width": 1320, "height": 700})
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on(
        "console",
        lambda m: print(m.text[:200], flush=True) if m.type == "error" else None,
    )
    p.on("requestfailed", lambda req: print(req.url, req.failure, flush=True))
    p.set_default_timeout(150000)
    p.goto("http://127.0.0.1:5188")
    p.wait_for_function("window.__vcStudio?.isReady()", timeout=120000)
    p.evaluate("window.__vcStudio.setPostFX(false)")
    p.add_style_tag(
        content=".viewport-header,.contact-wrap,.bottom-dock{visibility:hidden!important}"
    )

    def click(name):
        p.get_by_role("button", name=name, exact=True).evaluate("e=>e.click()")
        p.wait_for_timeout(800)

    def choose(name, value):
        p.get_by_label(name, exact=True).select_option(label=value)

    def take(name, pos, target):
        p.evaluate("args=>window.__vcStudio.setCamera(...args)", [pos, target])
        p.wait_for_timeout(850)
        p.screenshot(
            clip=p.locator("canvas").last.bounding_box(),
            path=str(out / (name + ".png")),
        )
        print(name, flush=True)

    click("Hotel")
    assert p.get_by_label("Business", exact=True).count() == 0
    take("hotel", [9, 8, 43], [0, 8, 5])
    take("lobby", [2, 2, 29], [0, 2.9, 6.5])
    choose("Ground floor", "Lobby and storefront")
    choose("Business", "Ramen shop")
    click("Generate")
    take("shop", [2, 2, 29], [0, 2.9, 6.5])
    choose("Neon", "Tokyo")
    p.get_by_label("Neon height (m)", exact=True).fill("8")
    click("Generate")
    take("tokyo", [11, 8, 43], [0, 8, 5])
    p.evaluate("window.__vcStudio.selectLighting('mood-c')")
    take("night", [11, 6, 41], [0, 8, 6])
    choose("Ground floor", "Lobby and two storefronts")
    choose("Second business", "Sushi bar")
    choose("Neon", "Chinatown")
    click("Generate")
    take("two", [2, 2, 29], [0, 2.9, 6.5])
    choose("Ground floor", "Hotel lobby only")
    click("Generate")
    assert p.get_by_label("Business", exact=True).count() == 0
    take("china", [11, 6, 41], [0, 8, 6])
    choose("Neon", "Western")
    p.locator("select:has(option[value=style-b])").select_option("style-b")
    click("Generate")
    take("western-hotel", [11, 6, 41], [0, 8, 6])
    choose("Ground floor", "Lobby and storefront")
    choose("Business", "Coffee shop")
    click("Generate")
    take("western-coffee", [11, 6, 36], [1, 7, 6])
    b.close()
    if errors:
        raise RuntimeError(errors)
