#define _POSIX_C_SOURCE 200809L
#include <gtk/gtk.h>
#include <webkit2/webkit2.h>
#include <gdk/gdkkeysyms.h>
#include <glib/gstdio.h>
#ifdef HAVE_APPINDICATOR
#include <libayatana-appindicator/app-indicator.h>
#endif
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <arpa/inet.h>
#include <sys/wait.h>
#include <libgen.h>
#include <limits.h>

static GPid g_server_pid = 0;
static int g_port = 4319;
static char g_url[128];
static GtkWidget *g_window = NULL;

static int is_port_open(int port) {
    int sock = socket(AF_INET, SOCK_STREAM, 0);
    if (sock < 0) return 0;
    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons((uint16_t)port);
    addr.sin_addr.s_addr = inet_addr("127.0.0.1");
    int ok = (connect(sock, (struct sockaddr *)&addr, sizeof(addr)) == 0);
    close(sock);
    return ok;
}

static void stop_server(void) {
    if (g_server_pid > 0) {
        kill(g_server_pid, SIGTERM);
        int status = 0;
        waitpid(g_server_pid, &status, WNOHANG);
        g_spawn_close_pid(g_server_pid);
        g_server_pid = 0;
    }
}

static void on_quit(GtkWidget *widget, gpointer data) {
    (void)widget;
    (void)data;
    stop_server();
    gtk_main_quit();
}

static void on_show(GtkWidget *widget, gpointer data) {
    (void)widget;
    (void)data;
    if (g_window) {
        gtk_widget_show_all(g_window);
        gtk_window_present(GTK_WINDOW(g_window));
    }
}

static gboolean on_delete_event(GtkWidget *widget, GdkEvent *event, gpointer data) {
    (void)event;
    (void)data;
#ifdef HAVE_APPINDICATOR
    gtk_widget_hide(widget);
    return TRUE;
#else
    (void)widget;
    stop_server();
    gtk_main_quit();
    return FALSE;
#endif
}

static int is_external_uri(const char *uri) {
    if (!uri) return 0;
    if (g_str_has_prefix(uri, "mailto:") || g_str_has_prefix(uri, "tel:")) return 1;
    if (!g_str_has_prefix(uri, "http://") && !g_str_has_prefix(uri, "https://")) return 0;
    char local_prefix[64];
    snprintf(local_prefix, sizeof(local_prefix), "http://127.0.0.1:%d", g_port);
    if (g_str_has_prefix(uri, local_prefix)) return 0;
    snprintf(local_prefix, sizeof(local_prefix), "http://localhost:%d", g_port);
    if (g_str_has_prefix(uri, local_prefix)) return 0;
    return 1;
}

static void open_external_uri(const char *uri) {
    if (!uri || !*uri) return;
    GError *err = NULL;
    if (!g_app_info_launch_default_for_uri(uri, NULL, &err)) {
        if (err) g_error_free(err);
        char *argv[] = { "xdg-open", (char *)uri, NULL };
        g_spawn_async(NULL, argv, NULL, G_SPAWN_SEARCH_PATH, NULL, NULL, NULL, NULL);
    }
}

static gboolean on_decide_policy(WebKitWebView *webview,
                                 WebKitPolicyDecision *decision,
                                 WebKitPolicyDecisionType type,
                                 gpointer data) {
    (void)webview;
    (void)data;
    if (type == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION ||
        type == WEBKIT_POLICY_DECISION_TYPE_NEW_WINDOW_ACTION) {
        WebKitNavigationPolicyDecision *nav = WEBKIT_NAVIGATION_POLICY_DECISION(decision);
        WebKitNavigationAction *action = webkit_navigation_policy_decision_get_navigation_action(nav);
        WebKitURIRequest *req = webkit_navigation_action_get_request(action);
        const char *uri = req ? webkit_uri_request_get_uri(req) : NULL;
        if (uri && is_external_uri(uri)) {
            open_external_uri(uri);
            webkit_policy_decision_ignore(decision);
            return TRUE;
        }
    }
    return FALSE;
}

static GtkWidget *on_create_web_view(WebKitWebView *webview,
                                     WebKitNavigationAction *action,
                                     gpointer data) {
    (void)webview;
    (void)data;
    WebKitURIRequest *req = webkit_navigation_action_get_request(action);
    const char *uri = req ? webkit_uri_request_get_uri(req) : NULL;
    if (uri && is_external_uri(uri)) {
        open_external_uri(uri);
    }
    return NULL;
}

static gboolean on_key_press(GtkWidget *widget, GdkEventKey *event, gpointer data) {
    (void)widget;
    WebKitWebView *webview = WEBKIT_WEB_VIEW(data);
    if (event->keyval == GDK_KEY_F12) {
        WebKitWebInspector *inspector = webkit_web_view_get_inspector(webview);
        webkit_web_inspector_show(inspector);
        return TRUE;
    }
    if (event->keyval == GDK_KEY_F5 ||
        ((event->state & GDK_CONTROL_MASK) && (event->keyval == GDK_KEY_r || event->keyval == GDK_KEY_R))) {
        webkit_web_view_reload(webview);
        return TRUE;
    }
    return FALSE;
}

static void ensure_backend_running(const char *app_dir) {
    if (is_port_open(g_port)) return;

    char server_path[PATH_MAX + 32];
    snprintf(server_path, sizeof(server_path), "%s/server/index.mjs", app_dir);

    char *argv[] = { "node", server_path, NULL };
    GError *err = NULL;
    if (!g_spawn_async(app_dir, argv, NULL, G_SPAWN_SEARCH_PATH | G_SPAWN_DO_NOT_REAP_CHILD,
                       NULL, NULL, &g_server_pid, &err)) {
        fprintf(stderr, "[fossai] Failed to start backend: %s\n", err ? err->message : "unknown");
        if (err) g_error_free(err);
        return;
    }
    for (int i = 0; i < 60; i++) {
        if (is_port_open(g_port)) break;
        g_usleep(100000);
    }
}

int main(int argc, char *argv[]) {
    const char *env_port = getenv("FOSSAI_PORT");
    if (env_port && atoi(env_port) > 0) g_port = atoi(env_port);

    int mode_dictate = 0;
    int mode_cursor = 0;
    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--dictate") == 0) mode_dictate = 1;
        if (strcmp(argv[i], "--smart-cursor") == 0) mode_cursor = 1;
    }

    if (mode_dictate) {
        snprintf(g_url, sizeof(g_url), "http://127.0.0.1:%d/?mode=dictate", g_port);
    } else if (mode_cursor) {
        snprintf(g_url, sizeof(g_url), "http://127.0.0.1:%d/?mode=smart-cursor", g_port);
    } else {
        snprintf(g_url, sizeof(g_url), "http://127.0.0.1:%d", g_port);
    }

    char exe_buf[PATH_MAX];
    ssize_t len = readlink("/proc/self/exe", exe_buf, sizeof(exe_buf) - 1);
    char app_dir[PATH_MAX];
    if (len > 0) {
        exe_buf[len] = '\0';
        strncpy(app_dir, dirname(exe_buf), sizeof(app_dir) - 1);
        app_dir[sizeof(app_dir) - 1] = '\0';
    } else if (!getcwd(app_dir, sizeof(app_dir))) {
        strcpy(app_dir, ".");
    }

    ensure_backend_running(app_dir);
    atexit(stop_server);

    gtk_init(&argc, &argv);

    g_window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
    if (mode_dictate) {
        gtk_window_set_title(GTK_WINDOW(g_window), "fossai Dictation");
        gtk_window_set_default_size(GTK_WINDOW(g_window), 540, 120);
        gtk_window_set_keep_above(GTK_WINDOW(g_window), TRUE);
        gtk_window_set_decorated(GTK_WINDOW(g_window), FALSE);
    } else if (mode_cursor) {
        gtk_window_set_title(GTK_WINDOW(g_window), "fossai Smart Cursor");
        gtk_window_set_default_size(GTK_WINDOW(g_window), 390, 420);
        gtk_window_set_keep_above(GTK_WINDOW(g_window), TRUE);
    } else {
        gtk_window_set_title(GTK_WINDOW(g_window), "fossai");
        gtk_window_set_default_size(GTK_WINDOW(g_window), 1320, 840);
    }
    gtk_window_set_position(GTK_WINDOW(g_window), GTK_WIN_POS_CENTER);
    gtk_window_set_role(GTK_WINDOW(g_window), "fossai");

    char icon_path[PATH_MAX + 32];
    snprintf(icon_path, sizeof(icon_path), "%s/fossai.svg", app_dir);
    if (g_file_test(icon_path, G_FILE_TEST_EXISTS)) {
        gtk_window_set_icon_from_file(GTK_WINDOW(g_window), icon_path, NULL);
    }

    char data_dir[PATH_MAX + 64];
    char cache_dir[PATH_MAX + 64];
    snprintf(data_dir, sizeof(data_dir), "%s/fossai/webkit-data", g_get_user_data_dir());
    snprintf(cache_dir, sizeof(cache_dir), "%s/fossai/webkit-cache", g_get_user_cache_dir());
    g_mkdir_with_parents(data_dir, 0700);
    g_mkdir_with_parents(cache_dir, 0700);

    WebKitWebsiteDataManager *mgr = webkit_website_data_manager_new(
        "base-data-directory", data_dir,
        "base-cache-directory", cache_dir,
        NULL
    );
    WebKitWebContext *ctx = webkit_web_context_new_with_website_data_manager(mgr);
    GtkWidget *webview = webkit_web_view_new_with_context(ctx);

    WebKitSettings *settings = webkit_web_view_get_settings(WEBKIT_WEB_VIEW(webview));
    webkit_settings_set_enable_developer_extras(settings, TRUE);
    webkit_settings_set_enable_javascript(settings, TRUE);
    webkit_settings_set_enable_media_stream(settings, TRUE);
    webkit_settings_set_enable_webgl(settings, TRUE);
    webkit_settings_set_enable_smooth_scrolling(settings, TRUE);

    gtk_container_add(GTK_CONTAINER(g_window), webview);

    g_signal_connect(g_window, "delete-event", G_CALLBACK(on_delete_event), NULL);
    g_signal_connect(g_window, "key-press-event", G_CALLBACK(on_key_press), webview);
    g_signal_connect(webview, "decide-policy", G_CALLBACK(on_decide_policy), NULL);
    g_signal_connect(webview, "create", G_CALLBACK(on_create_web_view), NULL);

#ifdef HAVE_APPINDICATOR
    AppIndicator *ind = app_indicator_new("fossai", "fossai", APP_INDICATOR_CATEGORY_APPLICATION_STATUS);
    app_indicator_set_status(ind, APP_INDICATOR_STATUS_ACTIVE);
    if (g_file_test(icon_path, G_FILE_TEST_EXISTS)) {
        app_indicator_set_icon_full(ind, icon_path, "fossai");
    }
    GtkWidget *menu = gtk_menu_new();
    GtkWidget *item_open = gtk_menu_item_new_with_label("Open fossai");
    GtkWidget *item_quit = gtk_menu_item_new_with_label("Quit fossai");
    g_signal_connect(item_open, "activate", G_CALLBACK(on_show), NULL);
    g_signal_connect(item_quit, "activate", G_CALLBACK(on_quit), NULL);
    gtk_menu_shell_append(GTK_MENU_SHELL(menu), item_open);
    gtk_menu_shell_append(GTK_MENU_SHELL(menu), gtk_separator_menu_item_new());
    gtk_menu_shell_append(GTK_MENU_SHELL(menu), item_quit);
    gtk_widget_show_all(menu);
    app_indicator_set_menu(ind, GTK_MENU(menu));
#endif

    webkit_web_view_load_uri(WEBKIT_WEB_VIEW(webview), g_url);
    gtk_widget_show_all(g_window);

    gtk_main();
    stop_server();
    return 0;
}
