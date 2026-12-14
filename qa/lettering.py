"""Run with python qa/lettering.py output_dir after npm run dev -- --port 5188. Requires Playwright and Chromium."""

import base64, os, sys, pathlib, shutil
from playwright.sync_api import sync_playwright

out = pathlib.Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
errors = []
with sync_playwright() as pw:
    b = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM") or shutil.which("chromium"),
        args=["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    p = b.new_page(viewport={"width": 1100, "height": 620})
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

    p.evaluate("window.__vcStudio.selectLighting('mood-c')")
    panel = p.locator('section[aria-label="Procedural building controls"]')
    panel.get_by_role("tab", name="Building", exact=True).click()
    select = panel.locator("select")
    select.nth(1).select_option("style-b")
    select.first.select_option("Townhouse")
    panel.get_by_label("Neon", exact=True).select_option("Regional")
    for i, (city, mode) in enumerate(
        [
            ("style-b", "Name + type"),
            ("style-b", "Name"),
            ("style-b", "Business type"),
            ("style-a", "Auto"),
            ("style-b", "Auto"),
            ("style-c", "Auto"),
            ("style-c", "Name + type"),
        ]
    ):
        select.nth(1).select_option(city)
        panel.get_by_label("Neon text").select_option(mode)
        if i == 0 or i == 3:
            panel.get_by_label("Sign name").fill("Dinuzzios" if i == 0 else "")
            panel.get_by_label("Type on sign").fill("Butcher" if i == 0 else "")
        text = panel.locator("small").first.inner_text()
        if i < 3:
            assert text == ["DINUZZIOS BUTCHER", "DINUZZIOS", "BUTCHER"][i]
        assert text not in ["HOUSE", "MAISON", "HOME"]
        panel.get_by_role("button", name="Generate", exact=True).click()
        data = p.evaluate("""async ()=>{
          const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
          await tick();
          window.__vcStudio.setCamera([5,7.2,19],[3.6,7.2,5]);
          await tick();await tick();
          return [...document.querySelectorAll('canvas')].at(-1).toDataURL('image/jpeg',0.94);
        }""")
        (out / f"{i}.jpg").write_bytes(base64.b64decode(data.split(",")[1]))
        print(i, text, flush=True)
    b.close()
    if errors:
        raise RuntimeError(errors)
