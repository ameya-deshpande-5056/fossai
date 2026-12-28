// fossai-hotkey — Native Linux X11 global hotkey daemon for fossai
// Binds:
//   Ctrl+Shift+Space -> launches `fossai --dictate`
//   Ctrl+Shift+K     -> launches `fossai --smart-cursor`

#include <X11/Xlib.h>
#include <X11/keysym.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/wait.h>

static void spawn_flag(const char* flag) {
    pid_t pid = fork();
    if (pid == 0) {
        setsid();
        execlp("fossai", "fossai", flag, (char*)NULL);
        _exit(127);
    }
}

int main(void) {
    Display* dpy = XOpenDisplay(NULL);
    if (!dpy) {
        fprintf(stderr, "[fossai-hotkey] Cannot open X11 display (Wayland session? Bind `fossai --dictate` and `fossai --smart-cursor` in desktop settings).\n");
        return 1;
    }

    Window root = DefaultRootWindow(dpy);
    unsigned int mods = ControlMask | ShiftMask;
    KeyCode kc_space = XKeysymToKeycode(dpy, XK_space);
    KeyCode kc_k = XKeysymToKeycode(dpy, XK_K);

    // Grab with and without NumLock (Mod2Mask) / CapsLock (LockMask)
    unsigned int locks[] = { 0, LockMask, Mod2Mask, LockMask | Mod2Mask };
    for (int i = 0; i < 4; i++) {
        XGrabKey(dpy, kc_space, mods | locks[i], root, True, GrabModeAsync, GrabModeAsync);
        XGrabKey(dpy, kc_k, mods | locks[i], root, True, GrabModeAsync, GrabModeAsync);
    }

    XSelectInput(dpy, root, KeyPressMask);
    printf("[fossai-hotkey] Listening: Ctrl+Shift+Space (dictate), Ctrl+Shift+K (smart-cursor)\n");
    fflush(stdout);

    XEvent ev;
    for (;;) {
        XNextEvent(dpy, &ev);
        if (ev.type == KeyPress) {
            // Reap finished children
            while (waitpid(-1, NULL, WNOHANG) > 0) {}
            if (ev.xkey.keycode == kc_space) {
                spawn_flag("--dictate");
            } else if (ev.xkey.keycode == kc_k) {
                spawn_flag("--smart-cursor");
            }
        }
    }
    XCloseDisplay(dpy);
    return 0;
}
