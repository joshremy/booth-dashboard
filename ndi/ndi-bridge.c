// ndi-bridge — tiny helper that lets Booth Dashboard show NDI video in a browser.
//
//   ndi-bridge discover --lib <libndi.dylib>
//       prints a JSON array of NDI sources (one line) whenever the list changes
//   ndi-bridge recv --lib <libndi.dylib> --source "<NDI name>" [--width 960] [--fps 15] [--quality 0.7] [--bandwidth lowest|highest]
//       receives the source and writes JPEG frames to stdout as <4-byte big-endian length><jpeg bytes>
//   ndi-bridge recv --source __test__ ...
//       built-in moving test pattern (no NDI needed)
//
// Status lines go to stderr ("STATUS <word> <detail>"). The process exits when stdin closes.
// The NDI runtime is loaded at run time with dlopen, so nothing NDI-specific is linked in.
// NDI® is a registered trademark of Vizrt NDI AB.

#include <CoreFoundation/CoreFoundation.h>
#include <CoreGraphics/CoreGraphics.h>
#include <ImageIO/ImageIO.h>
#include <dlfcn.h>
#include <math.h>
#include <poll.h>
#include <signal.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

// ---- NDI SDK declarations (subset, matching Processing.NDI.*.h) ----
typedef struct { const char *p_ndi_name; const char *p_url_address; } NDIlib_source_t;
typedef struct { bool show_local_sources; const char *p_groups; const char *p_extra_ips; } NDIlib_find_create_t;
typedef struct {
  NDIlib_source_t source_to_connect_to;
  int color_format;  // NDIlib_recv_color_format_e
  int bandwidth;     // NDIlib_recv_bandwidth_e
  bool allow_video_fields;
  const char *p_ndi_recv_name;
} NDIlib_recv_create_v3_t;
typedef struct {
  int xres, yres;
  int FourCC;
  int frame_rate_N, frame_rate_D;
  float picture_aspect_ratio;
  int frame_format_type;
  int64_t timecode;
  uint8_t *p_data;
  int line_stride_in_bytes;
  const char *p_metadata;
  int64_t timestamp;
} NDIlib_video_frame_v2_t;

enum { NDI_FRAME_NONE = 0, NDI_FRAME_VIDEO = 1, NDI_FRAME_ERROR = 4 };
enum { NDI_COLOR_RGBX_RGBA = 2 };
enum { NDI_BW_LOWEST = 0, NDI_BW_HIGHEST = 100 };

typedef struct { int length; int64_t timecode; char *p_data; } NDIlib_metadata_frame_t;

typedef bool (*fn_initialize)(void);
typedef void *(*fn_find_create_v2)(const NDIlib_find_create_t *);
typedef bool (*fn_find_wait_for_sources)(void *, uint32_t);
typedef const NDIlib_source_t *(*fn_find_get_current_sources)(void *, uint32_t *);
typedef void *(*fn_recv_create_v3)(const NDIlib_recv_create_v3_t *);
typedef void (*fn_recv_destroy)(void *);
typedef int (*fn_recv_capture_v2)(void *, NDIlib_video_frame_v2_t *, void *, void *, uint32_t);
typedef void (*fn_recv_free_video_v2)(void *, const NDIlib_video_frame_v2_t *);
typedef int (*fn_recv_get_no_connections)(void *);

static fn_initialize NDI_initialize;
static fn_find_create_v2 NDI_find_create_v2;
static fn_find_wait_for_sources NDI_find_wait_for_sources;
static fn_find_get_current_sources NDI_find_get_current_sources;
static fn_recv_create_v3 NDI_recv_create_v3;
static fn_recv_destroy NDI_recv_destroy;
static fn_recv_capture_v2 NDI_recv_capture_v2;
static fn_recv_free_video_v2 NDI_recv_free_video_v2;
static fn_recv_get_no_connections NDI_recv_get_no_connections;
// PTZ (optional — loaded lazily for the "ptz" command)
typedef bool (*fn_ptz_b)(void *);
typedef bool (*fn_ptz_f)(void *, float);
typedef bool (*fn_ptz_ff)(void *, float, float);
typedef bool (*fn_ptz_i)(void *, int);
typedef bool (*fn_ptz_if)(void *, int, float);
typedef void (*fn_free_meta)(void *, const NDIlib_metadata_frame_t *);
typedef int (*fn_capture_meta)(void *, void *, void *, NDIlib_metadata_frame_t *, uint32_t);
static fn_ptz_b NDI_ptz_is_supported, NDI_ptz_auto_focus;
static fn_ptz_f NDI_ptz_zoom_speed, NDI_ptz_focus_speed;
static fn_ptz_ff NDI_ptz_pan_tilt_speed;
static fn_ptz_i NDI_ptz_store_preset;
static fn_ptz_if NDI_ptz_recall_preset;
static fn_free_meta NDI_recv_free_metadata;
static void *g_lib;

static void status(const char *word, const char *detail) {
  fprintf(stderr, "STATUS %s %s\n", word, detail ? detail : "");
  fflush(stderr);
}

static bool load_ndi(const char *path) {
  if (!path || !*path) { status("error", "NO_LIBRARY"); return false; }
  void *h = dlopen(path, RTLD_NOW | RTLD_LOCAL);
  if (!h) { status("error", dlerror()); return false; }
  g_lib = h;
#define LOAD(var, name) var = (typeof(var))dlsym(h, name); if (!var) { status("error", "missing symbol " name); return false; }
  LOAD(NDI_initialize, "NDIlib_initialize");
  LOAD(NDI_find_create_v2, "NDIlib_find_create_v2");
  LOAD(NDI_find_wait_for_sources, "NDIlib_find_wait_for_sources");
  LOAD(NDI_find_get_current_sources, "NDIlib_find_get_current_sources");
  LOAD(NDI_recv_create_v3, "NDIlib_recv_create_v3");
  LOAD(NDI_recv_destroy, "NDIlib_recv_destroy");
  LOAD(NDI_recv_capture_v2, "NDIlib_recv_capture_v2");
  LOAD(NDI_recv_free_video_v2, "NDIlib_recv_free_video_v2");
  LOAD(NDI_recv_get_no_connections, "NDIlib_recv_get_no_connections");
#undef LOAD
  if (!NDI_initialize()) { status("error", "NDIlib_initialize failed (unsupported CPU?)"); return false; }
  return true;
}

static double now_s(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return ts.tv_sec + ts.tv_nsec / 1e9;
}

// Exit as soon as the parent closes our stdin (or dies).
static void check_parent(void) {
  struct pollfd p = { .fd = 0, .events = POLLIN };
  if (poll(&p, 1, 0) > 0) {
    char buf[64];
    if (read(0, buf, sizeof buf) <= 0) exit(0);
  }
  if (getppid() == 1) exit(0);
}

static void json_str(FILE *f, const char *s) {
  fputc('"', f);
  for (; s && *s; s++) {
    unsigned char c = (unsigned char)*s;
    if (c == '"' || c == '\\') fprintf(f, "\\%c", c);
    else if (c < 0x20) fprintf(f, "\\u%04x", c);
    else fputc(c, f);
  }
  fputc('"', f);
}

// ------------------------------------------------------------ discover
static int cmd_discover(const char *lib) {
  if (!load_ndi(lib)) return 2;
  NDIlib_find_create_t cfg = { .show_local_sources = true, .p_groups = NULL, .p_extra_ips = NULL };
  void *find = NDI_find_create_v2(&cfg);
  if (!find) { status("error", "find_create failed"); return 3; }
  status("ready", "");
  char *last = NULL;
  double lastPrint = 0;
  for (;;) {
    check_parent();
    NDI_find_wait_for_sources(find, 1000);
    uint32_t n = 0;
    const NDIlib_source_t *src = NDI_find_get_current_sources(find, &n);
    // build the line in memory so we only print on change (or every 10 s)
    char *buf = NULL; size_t len = 0;
    FILE *mem = open_memstream(&buf, &len);
    fputc('[', mem);
    for (uint32_t i = 0; i < n; i++) {
      if (i) fputc(',', mem);
      fprintf(mem, "{\"name\":"); json_str(mem, src[i].p_ndi_name);
      fprintf(mem, ",\"url\":"); json_str(mem, src[i].p_url_address);
      fputc('}', mem);
    }
    fputc(']', mem);
    fclose(mem);
    if (!last || strcmp(last, buf) != 0 || now_s() - lastPrint > 10) {
      printf("%s\n", buf);
      fflush(stdout);
      free(last); last = buf; lastPrint = now_s();
    } else free(buf);
  }
}

// ------------------------------------------------------------ JPEG output
static CGColorSpaceRef g_cs;

static void emit_jpeg(const uint8_t *rgba, int w, int h, int stride, int maxW, double quality) {
  CGDataProviderRef prov = CGDataProviderCreateWithData(NULL, rgba, (size_t)stride * h, NULL);
  CGImageRef img = CGImageCreate(w, h, 8, 32, stride, g_cs, kCGImageAlphaNoneSkipLast | kCGBitmapByteOrderDefault, prov, NULL, false, kCGRenderingIntentDefault);
  CGDataProviderRelease(prov);
  if (!img) return;
  CGImageRef out = img;
  if (maxW > 0 && w > maxW) {
    int tw = maxW, th = (int)lround((double)h * maxW / w);
    CGContextRef ctx = CGBitmapContextCreate(NULL, tw, th, 8, 0, g_cs, kCGImageAlphaNoneSkipLast | kCGBitmapByteOrderDefault);
    if (ctx) {
      CGContextSetInterpolationQuality(ctx, kCGInterpolationMedium);
      CGContextDrawImage(ctx, CGRectMake(0, 0, tw, th), img);
      out = CGBitmapContextCreateImage(ctx);
      CGContextRelease(ctx);
    }
  }
  CFMutableDataRef data = CFDataCreateMutable(NULL, 0);
  CGImageDestinationRef dst = CGImageDestinationCreateWithData(data, CFSTR("public.jpeg"), 1, NULL);
  if (dst) {
    CFNumberRef q = CFNumberCreate(NULL, kCFNumberDoubleType, &quality);
    const void *keys[] = { kCGImageDestinationLossyCompressionQuality };
    const void *vals[] = { q };
    CFDictionaryRef props = CFDictionaryCreate(NULL, keys, vals, 1, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    CGImageDestinationAddImage(dst, out, props);
    if (CGImageDestinationFinalize(dst)) {
      uint32_t n = (uint32_t)CFDataGetLength(data);
      uint8_t hdr[4] = { n >> 24, n >> 16, n >> 8, n };
      fwrite(hdr, 1, 4, stdout);
      fwrite(CFDataGetBytePtr(data), 1, n, stdout);
      fflush(stdout);
    }
    CFRelease(props); CFRelease(q); CFRelease(dst);
  }
  CFRelease(data);
  if (out != img) CGImageRelease(out);
  CGImageRelease(img);
}

// ------------------------------------------------------------ test pattern
static int cmd_test(int maxW, double fps, double quality) {
  const int W = 1280, H = 720;
  uint8_t *buf = malloc((size_t)W * H * 4);
  static const uint8_t bars[8][3] = { {235,235,235},{235,235,16},{16,235,235},{16,235,16},{235,16,235},{235,16,16},{16,16,235},{16,16,16} };
  status("live", "test pattern");
  for (int frame = 0;; frame++) {
    check_parent();
    double t0 = now_s();
    int sweep = (frame * 12) % W;
    for (int y = 0; y < H; y++) {
      uint8_t *row = buf + (size_t)y * W * 4;
      for (int x = 0; x < W; x++) {
        const uint8_t *c = bars[x * 8 / W];
        uint8_t r = c[0], g = c[1], b = c[2];
        if (y > H * 3 / 4) { uint8_t v = (uint8_t)(x * 255 / W); r = g = b = v; }
        if (abs(x - sweep) < 6) { r = 255; g = 64; b = 64; }
        row[x * 4] = r; row[x * 4 + 1] = g; row[x * 4 + 2] = b; row[x * 4 + 3] = 255;
      }
    }
    emit_jpeg(buf, W, H, W * 4, maxW, quality);
    double wait = 1.0 / fps - (now_s() - t0);
    if (wait > 0) usleep((useconds_t)(wait * 1e6));
  }
}

// ------------------------------------------------------------ receive
static int cmd_recv(const char *lib, const char *source, const char *url, int maxW, double fps, double quality, int bandwidth) {
  if (strcmp(source, "__test__") == 0) return cmd_test(maxW, fps, quality);
  if (!load_ndi(lib)) return 2;
  NDIlib_recv_create_v3_t cfg = {
    .source_to_connect_to = { .p_ndi_name = source, .p_url_address = (url && *url) ? url : NULL },
    .color_format = NDI_COLOR_RGBX_RGBA,
    .bandwidth = bandwidth,
    .allow_video_fields = false,
    .p_ndi_recv_name = "Booth Dashboard",
  };
  void *recv = NDI_recv_create_v3(&cfg);
  if (!recv) { status("error", "could not create NDI receiver"); return 3; }
  status("connecting", source);
  double last = 0, lastVideo = now_s(), lastStatus = 0, created = now_s();
  bool live = false;
  for (;;) {
    check_parent();
    NDIlib_video_frame_v2_t vf;
    memset(&vf, 0, sizeof vf);
    int type = NDI_recv_capture_v2(recv, &vf, NULL, NULL, 500);
    double t = now_s();
    if (type == NDI_FRAME_VIDEO) {
      lastVideo = t;
      if (!live) { live = true; char d[64]; snprintf(d, sizeof d, "%dx%d", vf.xres, vf.yres); status("live", d); }
      if (t - last >= 1.0 / fps - 0.004) {
        last = t;
        emit_jpeg(vf.p_data, vf.xres, vf.yres, vf.line_stride_in_bytes, maxW, quality);
      }
      NDI_recv_free_video_v2(recv, &vf);
    } else if (type == NDI_FRAME_ERROR) {
      status("error", "connection lost");
    }
    // Some senders occasionally ignore a first connection attempt: if we still have no
    // connection after 8 s, throw the receiver away and connect again.
    if (t - lastVideo > 8 && t - created > 8 && NDI_recv_get_no_connections(recv) == 0) {
      NDI_recv_destroy(recv);
      recv = NDI_recv_create_v3(&cfg);
      created = t;
      live = false;
      if (!recv) { status("error", "could not create NDI receiver"); return 3; }
      status("connecting", "retrying");
    }
    if (t - lastVideo > 3 && t - lastStatus > 3) {
      lastStatus = t;
      live = false;
      status(NDI_recv_get_no_connections(recv) > 0 ? "nosignal" : "connecting", source);
    }
  }
  NDI_recv_destroy(recv);
  return 0;
}

// ------------------------------------------------------------ PTZ control
// Reads commands from stdin, one per line:
//   PT <pan> <tilt>   pan/tilt speed, -1..1 (pan +1 = left, tilt +1 = up) — NDI convention
//   Z <speed>         zoom speed, -1 (out) .. +1 (in)
//   F <speed>         focus speed, -1 (near) .. +1 (far)
//   AF                auto focus
//   RP <n> <speed>    recall preset n (0-99) at speed 0..1
//   SP <n>            store preset n
//   STOP              stop all movement
static int cmd_ptz(const char *lib, const char *source, const char *url, bool dry) {
  if (!load_ndi(lib)) return 2;
#define LOADP(var, name) var = (typeof(var))dlsym(g_lib, name); if (!var) { status("error", "missing symbol " name); return 2; }
  LOADP(NDI_ptz_is_supported, "NDIlib_recv_ptz_is_supported");
  LOADP(NDI_ptz_auto_focus, "NDIlib_recv_ptz_auto_focus");
  LOADP(NDI_ptz_zoom_speed, "NDIlib_recv_ptz_zoom_speed");
  LOADP(NDI_ptz_focus_speed, "NDIlib_recv_ptz_focus_speed");
  LOADP(NDI_ptz_pan_tilt_speed, "NDIlib_recv_ptz_pan_tilt_speed");
  LOADP(NDI_ptz_store_preset, "NDIlib_recv_ptz_store_preset");
  LOADP(NDI_ptz_recall_preset, "NDIlib_recv_ptz_recall_preset");
  LOADP(NDI_recv_free_metadata, "NDIlib_recv_free_metadata");
#undef LOADP
  fn_capture_meta capture = (fn_capture_meta)NDI_recv_capture_v2;
  NDIlib_recv_create_v3_t cfg = {
    .source_to_connect_to = { .p_ndi_name = source, .p_url_address = (url && *url) ? url : NULL },
    .color_format = NDI_COLOR_RGBX_RGBA,
    .bandwidth = -10, // metadata only: no video, just control
    .allow_video_fields = false,
    .p_ndi_recv_name = "Booth Dashboard PTZ",
  };
  void *recv = NDI_recv_create_v3(&cfg);
  if (!recv) { status("error", "could not create NDI receiver"); return 3; }
  status("connecting", source);
  char line[256]; size_t len = 0;
  int lastState = -1;
  double created = now_s();
  for (;;) {
    // let NDI process the sender's metadata (that's how PTZ support is announced)
    NDIlib_metadata_frame_t m;
    memset(&m, 0, sizeof m);
    if (capture(recv, NULL, NULL, &m, 0) == 3) NDI_recv_free_metadata(recv, &m);
    int conns = NDI_recv_get_no_connections(recv);
    int state = conns <= 0 ? 0 : NDI_ptz_is_supported(recv) ? 2 : 1;
    if (state != lastState) {
      lastState = state;
      status(state == 2 ? "ptz-ready" : state == 1 ? "ptz-unsupported" : "connecting", source);
    }
    if (conns <= 0 && now_s() - created > 8) { // reconnect if the first attempt was ignored
      NDI_recv_destroy(recv);
      recv = NDI_recv_create_v3(&cfg);
      created = now_s();
      if (!recv) { status("error", "could not create NDI receiver"); return 3; }
    }
    struct pollfd p = { .fd = 0, .events = POLLIN };
    if (poll(&p, 1, 50) <= 0) { if (getppid() == 1) return 0; continue; }
    char c;
    ssize_t n;
    while ((n = read(0, &c, 1)) == 1) {
      if (c != '\n') { if (len < sizeof line - 1) line[len++] = c; continue; }
      line[len] = 0; len = 0;
      char cmd[8] = { 0 }; float a = 0, b = 0;
      int k = sscanf(line, "%7s %f %f", cmd, &a, &b);
      if (k < 1) continue;
      bool ok = true;
      if (!dry) {
        if (!strcmp(cmd, "PT")) ok = NDI_ptz_pan_tilt_speed(recv, a, b);
        else if (!strcmp(cmd, "Z")) ok = NDI_ptz_zoom_speed(recv, a);
        else if (!strcmp(cmd, "F")) ok = NDI_ptz_focus_speed(recv, a);
        else if (!strcmp(cmd, "AF")) ok = NDI_ptz_auto_focus(recv);
        else if (!strcmp(cmd, "RP")) ok = NDI_ptz_recall_preset(recv, (int)a, b);
        else if (!strcmp(cmd, "SP")) ok = NDI_ptz_store_preset(recv, (int)a);
        else if (!strcmp(cmd, "STOP")) ok = NDI_ptz_pan_tilt_speed(recv, 0, 0) & NDI_ptz_zoom_speed(recv, 0) & NDI_ptz_focus_speed(recv, 0);
        else ok = false;
      }
      fprintf(stderr, "CMD %s ok=%d%s\n", line, ok, dry ? " (dry run)" : "");
      fflush(stderr);
      // pollfd said there was data; stop after one burst so the metadata loop keeps running
      struct pollfd q = { .fd = 0, .events = POLLIN };
      if (poll(&q, 1, 0) <= 0) break;
    }
    if (n == 0) { // stdin closed: stop the camera and exit
      if (!dry) { NDI_ptz_pan_tilt_speed(recv, 0, 0); NDI_ptz_zoom_speed(recv, 0); NDI_ptz_focus_speed(recv, 0); }
      NDI_recv_destroy(recv);
      return 0;
    }
  }
}

int main(int argc, char **argv) {
  signal(SIGPIPE, SIG_DFL);
  if (argc < 2) { fprintf(stderr, "usage: ndi-bridge discover|recv [options]\n"); return 1; }
  const char *lib = NULL, *source = NULL, *url = NULL;
  int width = 960, bandwidth = NDI_BW_HIGHEST;
  double fps = 15, quality = 0.7;
  bool dry = false;
  for (int i = 2; i < argc; i++) if (!strcmp(argv[i], "--dry")) dry = true;
  for (int i = 2; i + 1 < argc; i += 2) {
    if (!strcmp(argv[i], "--lib")) lib = argv[i + 1];
    else if (!strcmp(argv[i], "--source")) source = argv[i + 1];
    else if (!strcmp(argv[i], "--url")) url = argv[i + 1];
    else if (!strcmp(argv[i], "--width")) width = atoi(argv[i + 1]);
    else if (!strcmp(argv[i], "--fps")) fps = atof(argv[i + 1]);
    else if (!strcmp(argv[i], "--quality")) quality = atof(argv[i + 1]);
    else if (!strcmp(argv[i], "--bandwidth")) bandwidth = strcmp(argv[i + 1], "lowest") ? NDI_BW_HIGHEST : NDI_BW_LOWEST;
  }
  if (fps < 1) fps = 1;
  if (fps > 60) fps = 60;
  if (quality < 0.1) quality = 0.1;
  if (quality > 1) quality = 1;
  g_cs = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  if (!strcmp(argv[1], "discover")) return cmd_discover(lib);
  if (!strcmp(argv[1], "recv") && source) return cmd_recv(lib, source, url, width, fps, quality, bandwidth);
  if (!strcmp(argv[1], "ptz") && source) return cmd_ptz(lib, source, url, dry);
  fprintf(stderr, "bad arguments\n");
  return 1;
}
