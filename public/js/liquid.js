// Liquid Color fill: live, morphing "liquid glass" contours.
//
// A slowly changing height map (layered 3-D noise, gently warped) is drawn as topographic contour
// lines. Because the map itself keeps changing, the lines flow, merge and split into each other
// instead of a fixed picture being moved around. Each line is a rounded ridge of glass: it varies
// in thickness, catches a crisp highlight on the side facing the light, has a tinted rim, and casts
// a soft shadow onto the colour beneath. The glass bends light like a lens: through it you see the
// colour from beside it (more so toward its edges), light that passed through glows along its far
// inside edge and is focused into a bright line in its shadow, and because each colour of light
// bends by a different amount, its edges and glints split into thin fringes of colour.
// Underneath, pools of the widget's 2–3 colours swirl and blend (mixed in linear light, so blends
// stay luminous instead of muddy) and drift the other way from the glass, so the two layers have
// depth. A broad, slow sheen of light passes over the glass.
//
// One WebGL renderer is shared by every Liquid Color widget: it draws each widget's frame and
// copies it into that widget's own <canvas>. It runs at ~30 fps (the motion is slow), skips widgets
// that aren't on screen, and pauses while the screen is hidden.

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';

const FRAG = `#ifdef GL_OES_standard_derivatives
#extension GL_OES_standard_derivatives : enable
#endif
precision highp float;
uniform vec2 uRes;      // render size in pixels
uniform float uPx;      // render pixels per widget pixel
uniform vec2 uSize;     // widget size in widget pixels
uniform float uUnit;    // pattern scale: widget px per pattern unit (bigger on big widgets, so pages stay calm)
uniform float uTime;
uniform float uSeed;
uniform float uN;       // number of colours (2 or 3)
uniform float uVig;     // edge darkening: 1 for a page background, less for a widget
uniform vec3 uC1, uC2, uC3; // linear-light colours

// 3-D simplex noise with its exact slope (Ashima Arts / Stefan Gustavson, MIT licence) — notice in NOTICE.md
vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-.85373472095314*r;}
float snoise(vec3 v, out vec3 gr){
  const vec2 C=vec2(1./6.,1./3.);const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy));vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz);vec3 l=1.-g;vec3 i1=min(g.xyz,l.zxy);vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx;vec3 x2=x0-i2+C.yyy;vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  float n_=.142857142857;vec3 ns=n_*D.wyz-D.xzx;
  vec4 j=p-49.*floor(p*ns.z*ns.z);vec4 x_=floor(j*ns.z);vec4 y_=floor(j-7.*x_);
  vec4 x=x_*ns.x+ns.yyyy;vec4 y=y_*ns.x+ns.yyyy;vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy);vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.+1.;vec4 s1=floor(b1)*2.+1.;vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x);vec3 p1=vec3(a0.zw,h.y);vec3 p2=vec3(a1.xy,h.z);vec3 p3=vec3(a1.zw,h.w);
  vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.);
  vec4 m2=m*m;vec4 m4=m2*m2;
  vec4 pdx=vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3));
  vec4 tm=m2*m*pdx;
  gr=42.*(-8.*(tm.x*x0+tm.y*x1+tm.z*x2+tm.w*x3)+m4.x*p0+m4.y*p1+m4.z*p2+m4.w*p3);
  return 42.*dot(m4,pdx);
}

const vec2 LD = vec2(-.53, .85);   // light from the top-left (y points up here)
const vec3 L = vec3(-.42, .67, .61); // the same light, tilted toward the viewer
const vec3 H = vec3(-.2342, .3735, .8976); // halfway between the light and the viewer

// the colour pools at a point, from its two swirl values
vec3 pool(float a, float b){
  vec3 c = mix(uC1, uC2, smoothstep(-.5, .6, a));
  if (uN > 2.5) c = mix(c, uC3, smoothstep(-.2, .7, b) * .9);
  return c * (1. + .45 * smoothstep(.25, 1., a * .55 + b * .45)); // light welling up from below in places
}

// light on a rounded glass bead at "o" across it (-1 … 0 crest … 1): x = diffuse, y = highlight,
// z = rim, w = light that passed through the glass and glows along its far inside edge
vec4 bead(float o, vec2 dir){
  vec3 N = normalize(vec3(dir * o * .92, sqrt(max(1. - o * o * .85, 0.))));
  float nh = max(dot(N, H), 0.);
  float n22 = pow(nh, 22.);
  float tr = max(-dot(N.xy, LD), 0.);
  return vec4(max(dot(N, L), 0.), n22 + n22 * n22 * n22 * n22 * nh * nh * .7, (1. - N.z) * (1. - N.z), tr * tr * smoothstep(1., .72, abs(o)));
}

void main(){
  // position in widget pixels, then in "pattern" units
  vec2 px = gl_FragCoord.xy / uPx;
  vec2 p = px / uUnit;
  float t = uTime;
  float s = uSeed;

  // ---- the glass landscape (drifts one way)
  vec2 pl = p + vec2(.05, -.032) * t;
  vec3 gq1, gq2, gA, gB;
  vec2 q = vec2(snoise(vec3(pl * .45, t * .30 + s), gq1), snoise(vec3(pl * .45 + 5.2, t * .30 + s + 3.1), gq2));
  vec2 dqx = gq1.xy * .45, dqy = gq2.xy * .45;      // how the warp changes across the screen
  float fa = snoise(vec3(pl * .85 + q * .42, t * .22 + s), gA);
  float fb = snoise(vec3(pl * 1.6 - q * .35, t * .34 + s + 9.), gB);
  float f = fa * .84 + fb * .16;
  // its exact slope (warp included), per widget px — so every ridge's width is even and true
  vec2 sA = .85 * gA.xy + .42 * (gA.x * dqx + gA.y * dqy);
  vec2 sB = 1.6 * gB.xy - .35 * (gB.x * dqx + gB.y * dqy);
  vec2 grad = (sA * .84 + sB * .16) / uUnit;

  // ---- contour lines: one every 1/BANDS of the height range
  const float BANDS = 2.7;
  float g = fract(f * BANDS + .5) - .5;             // signed offset from the nearest line, in bands
  vec2 gv = grad * BANDS;
  float glen = max(length(gv), 1e-5);
  vec2 dir = gv / glen;                             // uphill, across the line
  float gs = g / glen;                              // signed distance to the line, in widget px
  // half-width: swells and thins along each line (3–8 px wide), never crowding its neighbours
  float W = mix(1.5, 4., smoothstep(-.55, .65, q.y * .8 + fb * .45)) * clamp(uUnit / 330., .72, 1.); // finer on small widgets
  W = min(W, .26 / glen);
  float keep = 1., keepShadow = 1.;
#ifdef GL_OES_standard_derivatives
  // how tightly the line curls here (its radius in widget px): tight curls thin down, and the
  // tiniest loops fade away instead of leaving specks
  float R = 1. / max(abs(dFdx(dir.x) + dFdy(dir.y)) * uPx, 1e-4);
  W = min(W, R * .38);
  keep = smoothstep(1.5, 5., R);
  keepShadow = smoothstep(4., 10., R);  // a vanishing bead's shadow goes first, so it never leaves a smudge
#endif
  float aa = .75 / uPx;
  float ld = dot(LD, dir);                          // how squarely the light crosses this ridge

  // ---- the colour underneath (drifts the other way, swirled by the same currents)
  vec2 pc = p * .42 + q * .3 + vec2(-.035, .022) * t;
  vec3 g1, g2;
  float n1 = snoise(vec3(pc + 20., t * .16 + s), g1);
  float n2 = snoise(vec3(pc * .9 - 15., t * .14 + s + 7.), g2);
  // how those swirls change per widget px, so the glass can show the colour from beside it
  vec2 J1 = (.42 * g1.xy + .3 * (g1.x * dqx + g1.y * dqy)) / uUnit;
  vec2 J2 = .9 * (.42 * g2.xy + .3 * (g2.x * dqx + g2.y * dqy)) / uUnit;
  float shade = 1. + clamp(dot(grad * uUnit, LD) * .07, -.14, .14); // soft hills catch the light, hollows fall into shade
  vec3 col = pool(n1, n2) * shade;
  vec3 hue = col / max(max(col.r, col.g), max(col.b, .002)); // the local colour at full brightness

  // a broad band of light sweeping slowly across the glass
  vec2 uv = px / max(uSize.x, uSize.y);
  float sheen = smoothstep(-.2, 1., sin(dot(uv, vec2(.75, -.62)) * 2.6 - t * .32 + s));

  // ---- soft shadow cast by the raised glass, offset away from the light
  float shd = abs(gs + ld * 3.4);
  float shadow = (1. - smoothstep(W * .4, W + 7., shd)) * keepShadow;
  // ...with the light the bead gathers focused into a bright line inside it, split into colour
  float cz = gs + ld * (W * 1.05 + 2.4);
  vec3 cr = (vec3(cz) + vec3(.35, 0., -.35) * ld * (W * .5 + .6)) / (W * .4 + .6);
  vec3 caustic = exp(-cr * cr) * abs(ld) * keepShadow;

  // ---- the glass ridge: a rounded bead, lit from the top-left. Glass bends light, and bends each
  // colour a little differently: looking through the bead you see the colour from beside it (more
  // and more toward its edges), its edges split into thin fringes of colour, and its glints break
  // into a tiny spectrum. Red, green and blue are each worked out with their own bend.
  vec3 k = vec3(-1., 0., 1.);                       // red bends least, blue most
  vec3 Wc = W * (1. + k * .1);
  vec3 gc = vec3(gs) + k * ld * W * .26;
  vec3 cov = (1. - smoothstep(Wc - aa, Wc + aa, abs(gc))) * keep; // how much of this pixel is glass, per colour
  vec3 oc = clamp((vec3(gs) + k * ld * W * .06) / max(W * (1. + k * .03), 1e-3), -1., 1.); // glints split far less
  vec4 lr = bead(oc.r, dir), lg = bead(oc.g, dir), lb = bead(oc.b, dir);
  vec3 diff = vec3(lr.x, lg.x, lb.x), spec = vec3(lr.y, lg.y, lb.y), rim = vec3(lr.z, lg.z, lb.z), thru = vec3(lr.w, lg.w, lb.w);
  // the view through the glass: bent outward, steeply near the edges
  float og = oc.g;
  float bend = og * .92 / max(sqrt(max(1. - og * og * .85, 0.)), .3) * uUnit * .16;
  vec3 bc = bend * vec3(.72, 1., 1.32);
  vec2 dn = dir * bc.r;
  vec3 lens = vec3(pool(n1 + dot(J1, dn), n2 + dot(J2, dn)).r, 0., 0.);
  dn = dir * bc.g; lens.g = pool(n1 + dot(J1, dn), n2 + dot(J2, dn)).g;
  dn = dir * bc.b; lens.b = pool(n1 + dot(J1, dn), n2 + dot(J2, dn)).b;
  lens *= shade;
  lens = mix(vec3(dot(lens, vec3(.2126, .7152, .0722))), lens, 1.12) * 1.06; // glass gathers colour and light

  vec3 under = 1. - shadow * .5 * (1. - cov);
  col *= under * (1. + caustic * (1. - cov) * (.8 + .6 * sheen));
  vec3 glass = lens * (.75 + .7 * diff)                          // the bent view, shaded like a bead
             + mix(vec3(1.), hue, .2) * spec * (.7 + .8 * sheen)   // crisp highlight, brighter in the sheen
             + mix(vec3(1.), hue, .65) * rim * (.16 + .14 * sheen)  // tinted rim
             + mix(hue, vec3(1.), .4) * thru * (.2 + .2 * sheen)      // light bent through the glass
             + hue * .025;                                     // a little light caught inside
  col = mix(col, glass, cov);

  col *= 1. + .07 * sheen;                          // the sheen lifts everything a touch

  // ---- gentle vignette
  vec2 e = px / uSize - .5;
  col *= 1. - uVig * .5 * dot(e, e);

  // back to screen colour, with a hair of static noise so dark gradients never band
  col = pow(max(col, 0.), vec3(1. / 2.2));
  col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.;
  gl_FragColor = vec4(col, 1.);
}`;

let gl; // undefined = not tried yet, null = unavailable
let glCanvas, prog, U = {};
const items = new Set();
let raf = 0, last = 0;

function init() {
  if (gl !== undefined) return !!gl;
  gl = null;
  try {
    glCanvas = document.createElement('canvas');
    glCanvas.width = glCanvas.height = 256;
    const c = glCanvas.getContext('webgl', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true, powerPreference: 'low-power' });
    if (!c) return false;
    c.getExtension('OES_standard_derivatives'); // lets tight curls thin out (optional)
    const sh = (type, src) => { const s = c.createShader(type); c.shaderSource(s, src); c.compileShader(s); if (!c.getShaderParameter(s, c.COMPILE_STATUS)) throw new Error(c.getShaderInfoLog(s)); return s; };
    const p = c.createProgram();
    c.attachShader(p, sh(c.VERTEX_SHADER, VERT));
    c.attachShader(p, sh(c.FRAGMENT_SHADER, FRAG));
    c.linkProgram(p);
    if (!c.getProgramParameter(p, c.LINK_STATUS)) throw new Error(c.getProgramInfoLog(p));
    c.useProgram(p);
    const buf = c.createBuffer();
    c.bindBuffer(c.ARRAY_BUFFER, buf);
    c.bufferData(c.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), c.STATIC_DRAW); // one triangle covers the screen
    const loc = c.getAttribLocation(p, 'a');
    c.enableVertexAttribArray(loc);
    c.vertexAttribPointer(loc, 2, c.FLOAT, false, 0, 0);
    for (const n of ['uRes', 'uPx', 'uSize', 'uUnit', 'uTime', 'uSeed', 'uN', 'uVig', 'uC1', 'uC2', 'uC3']) U[n] = c.getUniformLocation(p, n);
    glCanvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gl = null; });
    prog = p;
    gl = c;
  } catch (e) {
    console.warn('Liquid Color: WebGL unavailable, using the simple version', e);
    gl = null;
  }
  return !!gl;
}

/** Can this device draw live Liquid Color? */
export function liquidSupported() { return init(); }

// colours are mixed and lit in linear light (so blends stay bright), then turned back for the screen
const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const rgb = (hex) => {
  const m = /^#?([0-9a-f]{6})/i.exec(String(hex || ''));
  const n = m ? parseInt(m[1], 16) : 0x3b82f6;
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255].map(lin);
};

/** Start (or update) live drawing into this canvas. cfg: { cols: [hex…], secs, seed, ww, page } */
export function setLiquid(canvas, cfg) {
  canvas._lq = { cols: cfg.cols.map(rgb), n: cfg.cols.length, secs: cfg.secs, seed: cfg.seed, ww: cfg.ww, vig: cfg.page ? 1 : 0.45 };
  items.add(canvas);
  if (!raf) raf = requestAnimationFrame(tick);
}

function tick(now) {
  raf = 0;
  if (!items.size || !gl) return;
  raf = requestAnimationFrame(tick);
  if (document.hidden || now - last < 32) return; // ~30 fps is plenty for slow liquid motion
  last = now;
  for (const c of items) {
    if (!c.isConnected) { items.delete(c); continue; }
    draw(c, now);
  }
}

function draw(c, now) {
  const r = c.getBoundingClientRect();
  if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return; // off screen or hidden
  const cfg = c._lq;
  const dpr = Math.min(window.devicePixelRatio || 1, 2); // full sharpness on Retina screens
  let w = r.width * dpr, h = r.height * dpr;
  const k = Math.min(1, 1100 / Math.max(w, h)); // cap the work for very big widgets; the browser scales it up
  w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  if (glCanvas.width < w || glCanvas.height < h) { glCanvas.width = Math.max(glCanvas.width, w); glCanvas.height = Math.max(glCanvas.height, h); }
  const ww = Math.max(1, cfg.ww);
  gl.viewport(0, 0, w, h);
  gl.uniform2f(U.uRes, w, h);
  gl.uniform1f(U.uPx, w / ww);
  gl.uniform2f(U.uSize, ww, (ww * r.height) / r.width);
  gl.uniform1f(U.uUnit, Math.min(360, Math.max(170, ww * 0.33)));
  // speed: seconds for "one full round" — a lower number flows faster
  gl.uniform1f(U.uTime, ((now / 1000) * 6) / Math.max(1, cfg.secs) % 20000);
  gl.uniform1f(U.uSeed, cfg.seed);
  gl.uniform1f(U.uN, cfg.n);
  gl.uniform1f(U.uVig, cfg.vig);
  gl.uniform3fv(U.uC1, cfg.cols[0]);
  gl.uniform3fv(U.uC2, cfg.cols[1] || cfg.cols[0]);
  gl.uniform3fv(U.uC3, cfg.cols[2] || cfg.cols[1] || cfg.cols[0]);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const ctx = c._ctx || (c._ctx = c.getContext('2d'));
  ctx.drawImage(glCanvas, 0, glCanvas.height - h, w, h, 0, 0, w, h);
}
