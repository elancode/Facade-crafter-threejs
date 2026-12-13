"""Run with python qa/views.py output_dir after npm run dev. Requires Playwright and Chromium."""

import os, sys, pathlib, shutil
from playwright.sync_api import sync_playwright

out = pathlib.Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
unsigned = "--unsigned" in sys.argv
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
    cases = [
        ("Ramen shop", 48291),
        ("Sushi bar", 91),
        ("Izakaya", 831),
        ("Ramen shop", 721),
    ]
    if unsigned:
        p.evaluate("window.__vcStudio.selectLighting('mood-c')")
        cases = [("Sushi bar", 715), ("Izakaya", 89), ("Ramen shop", 582)]
    for i, (name, seed) in enumerate(cases):
        p.get_by_label("Seed", exact=True).fill(str(seed))
        p.get_by_role("button", name=name, exact=True).evaluate("e=>e.click()")
        p.wait_for_timeout(900)
        if (unsigned and i == 0) or i == 3:
            p.get_by_label("Restaurant signs").evaluate("e=>e.click()")
        p.wait_for_timeout(750)
        views = (
            [[0, 1.65, 14.2], [6, 4, 14]]
            if not unsigned
            else [[-4, 2, 14], [10, 8, 25]]
        )
        for j, pos in enumerate(views):
            p.evaluate(
                "pos=>window.__vcStudio.setCamera(pos,pos[2]>20?[0,5,0]:[0,2.1,4.25])",
                pos,
            )
            p.wait_for_timeout(750)
            p.screenshot(
                clip=p.locator("canvas").last.bounding_box(),
                path=str(out / f"{i}-{j}.png"),
            )
            print(i, j, flush=True)
    if unsigned:
        p.locator("select:has(option:text-is('Apartment'))").select_option("Apartment")
        p.locator("select:has(option:text-is('None'))").select_option("None")
        p.get_by_label("Width (m)", exact=True).fill("9")
        p.get_by_label("Floors", exact=True).fill("4")
        p.get_by_role("button", name="Generate", exact=True).evaluate("e=>e.click()")
        p.wait_for_timeout(1000)
        p.evaluate("window.__vcStudio.setCamera([13,9,31],[0,7,0])")
        p.wait_for_timeout(900)
        p.screenshot(
            clip=p.locator("canvas").last.bounding_box(),
            path=str(out / "apartment.png"),
        )
    b.close()
    if errors:
        raise RuntimeError(errors)
