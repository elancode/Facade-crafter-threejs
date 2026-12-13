"""Run with python qa/retail.py output_dir after npm run dev -- --port 5188. Requires Playwright and Chromium."""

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
    p = b.new_page(viewport={"width": 1380, "height": 735})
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

    shops = [
        "Pharmacy",
        "Clothing store",
        "Bookstore",
        "Convenience store",
        "Market",
        "Bakery",
        "Patisserie",
        "Deli",
    ]
    for i, shop in enumerate(shops):
        for view in ("inside", "street"):
            data = p.evaluate(
                """async ([shop,view])=>{
              const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
              const panel=document.querySelector('section[aria-label="Procedural building controls"]');
              if(view==='inside'){
                for(const [el,value] of [[panel.querySelectorAll('select')[1],'style-c'],[panel.querySelector('[aria-label="Business"]'),shop]]){
                  el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));
                  await Promise.resolve();
                }
                await tick();
                [...panel.querySelectorAll('button')].find(el=>el.textContent==='Generate').click();
                await tick();
              }
              const a=view==='inside'?[[-1.72,1.62,4.01],[.83,1.24,-2.1]]:[[0,1.56,14.6],[0,1.42,4]];
              window.__vcStudio.setCamera(...a);
              await tick();await tick();
              return [...document.querySelectorAll('canvas')].at(-1).toDataURL('image/jpeg',0.94);
            }""",
                [shop, view],
            )
            (out / f"{i}-{view}.jpg").write_bytes(base64.b64decode(data.split(",")[1]))
            print(shop, view, flush=True)
    b.close()
    if errors:
        raise RuntimeError(errors)
