/**
 * Swoop for DeepSeek Harness — host half.
 *
 * A real-time computer-use loop: it watches the screen (continuous capture),
 * understands voice/text instructions, and drives the mouse and keyboard.
 * Works on Windows, macOS and Linux through native/swoop_bridge.py
 * (Python + Pillow; input through SendInput / Quartz / xdotool).
 */
import { NativeBridge } from './host/bridge.js';
import { createEngine } from './host/engine.js';
import { registerRoutes } from './host/server.js';

export function apply(ctx) {
  const log = (msg) => {
    try {
      if (ctx.logger && typeof ctx.logger.info === 'function') ctx.logger.info(msg);
      else console.log(msg);
    } catch {
      console.log(msg);
    }
  };

  const bridge = new NativeBridge({ log });
  const engine = createEngine({ ctx, bridge, log });
  if (bridge && typeof bridge === 'object') {
    bridge.onEvent = (ev) => { if (ev && ev.event === 'emergency' && engine) engine.stop(); };
  }

  // Warm the bridge in the background (best effort) so the first capture is fast.
  void bridge.start().then((ready) => { engine.setInfo(ready); }).catch((err) => {
    log('swoop: bridge not ready — ' + String(err && err.message ? err.message : err));
  });

  let disposeRoutes = null;
  ctx.effect(() => {
    disposeRoutes = registerRoutes(ctx, engine, { log });
    return () => {
      try { if (disposeRoutes) disposeRoutes(); } catch {}
      bridge.dispose();
    };
  }, 'swoop: routes + native bridge');
}
