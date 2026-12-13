"""Run with CHROMIUM=/usr/bin/google-chrome python3 qa/street.py /tmp/street after npm run dev."""

import os, sys, pathlib, shutil
from playwright.sync_api import sync_playwright

out = pathlib.Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
errors = []

with sync_playwright() as pw:
    exe = os.getenv("CHROMIUM") or shutil.which("chromium") or shutil.which("google-chrome")
    b = pw.chromium.launch(
        executable_path=exe,
        args=["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    p = b.new_page(viewport={"width": 1440, "height": 840})
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on(
        "console",
        lambda m: print("CONSOLE ERROR:", m.text[:240], flush=True) if m.type == "error" else None,
    )
    p.set_default_timeout(150000)
    p.goto("http://127.0.0.1:5188")
    p.wait_for_function("window.__vcStudio?.isReady()", timeout=120000)
    p.evaluate("window.__vcStudio.setPostFX(false)")
    p.evaluate("window.__vcStudio.setCaptureMode(true)")

    def click(name):
        p.get_by_role("button", name=name, exact=True).evaluate("e=>e.click()")
        p.wait_for_timeout(1400)

    def snap(name):
        p.wait_for_timeout(900)
        p.screenshot(path=str(out / f"{name}.png"))
        print("captured", name, flush=True)

    # 1. Switch to Street tab (default 5-building Paris row)
    p.get_by_role("tab", name="Street", exact=True).evaluate("e=>e.click()")
    p.wait_for_timeout(1600)
    snap("01-paris-row")

    # 2. Paris Boulevard (Both sides, Apéro lighting)
    click("Paris Boulevard")
    snap("02-paris-boulevard")

    # 3. SoHo Block
    click("SoHo Block")
    snap("03-soho-block")

    # 4. Tokyo Yokocho (Both sides, Alleys, Vibrant neon, Evening)
    click("Tokyo Yokocho")
    snap("04-tokyo-yokocho-overview")

    # 5. Tokyo Yokocho Street-level eye-height view
    click("Street view")
    snap("05-tokyo-yokocho-walk")

    # 6. Midtown Avenue (NY Midtown Art Deco towers + rooftop water towers)
    click("Midtown Avenue")
    snap("06-midtown-avenue")

    # 7. California Main St (Spanish Revival stucco + terracotta hip roofs)
    click("California Main St")
    snap("07-california-main-st")

    # 8. Mumbai Colaba (South Mumbai Art Deco verandahs + monsoon chajjas + saffron neon)
    click("Mumbai Colaba")
    snap("08-mumbai-colaba")

    # 9. Select an individual lot chip to verify inline editor
    p.locator('button:has-text("N2 ")').first.evaluate("e=>e.click()")
    p.wait_for_timeout(1200)
    snap("09-lot-editor-focus")

    b.close()
    if errors:
        raise RuntimeError(errors)
