const { withAndroidManifest, withDangerousMod, withMainActivity, withMainApplication, AndroidConfig } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

module.exports = config => {
  const pkg = config.android.package;
  const dev = pkg === "com.nasooholabi.saddlebag";
  if (!dev) withMainApplication(config, mod => {
    const app = mod.modResults;
    const setup = "installAssistantNetwork(this)";
    if (!app.contents.includes(setup)) {
      if (!app.contents.includes("loadReactNative(this)")) throw Error("Missing Android initialization hook");
      app.contents = app.contents.replace("loadReactNative(this)", setup + "\n    loadReactNative(this)");
    }
    return mod;
  });
  withAndroidManifest(config, mod => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    const main = AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults);
    function component(tag, name, attrs, action, extra = {}) {
      app[tag] = (app[tag] || []).filter(c => c.$["android:name"] !== name);
      app[tag].push({ $: { "android:name": name, ...attrs },
        "intent-filter": [{ action: [{ $: { "android:name": action } }] }],
        "meta-data": extra.meta || [] });
    }
    const meta = (name, resource) => ({ $: { "android:name": name, "android:resource": resource } });
    main["meta-data"] = (main["meta-data"] || []).filter(m => m.$["android:name"] !== "android.app.shortcuts");
    main["meta-data"].push(meta("android.app.shortcuts", "@xml/ledger_shortcuts"));
    // Remove the old launcher even when prebuild reuses an existing manifest.
    app.activity = app.activity.filter(a => a.$["android:name"] !== ".ScratchLauncher");
    component("service", ".ScratchTile", { "android:exported": "true", "android:label": dev ? "Scratch Dev" : "Scratch",
      "android:icon": "@drawable/ic_scratch", "android:permission": "android.permission.BIND_QUICK_SETTINGS_TILE" },
      "android.service.quicksettings.action.QS_TILE");
    component("receiver", ".CaptureWidget", { "android:exported": "false", "android:label": config.name },
      "android.appwidget.action.APPWIDGET_UPDATE", { meta: [meta("android.appwidget.provider", "@xml/capture_widget")] });
    return mod;
  });
  withMainActivity(config, mod => {
    const hook = "if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)";
    if (!mod.modResults.contents.includes(hook)) {
      mod.modResults.contents = mod.modResults.contents.replace("super.onCreate(null)", "super.onCreate(null)\n    " + hook);
    }
    return mod;
  });
  return withDangerousMod(config, ["android", mod => {
    const main = path.join(mod.modRequest.platformProjectRoot, "app/src/main");
    const write = (file, data) => {
      const dest = path.join(main, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, data);
    };
    for (const name of dev ? ["Capture.kt"] : ["Capture.kt", "AssistantNetwork.kt"]) {
      const source = fs.readFileSync(path.join(__dirname, "android", name), "utf8");
      write("java/" + pkg.replaceAll(".", "/") + "/" + name, source.replace(/^package .+/, "package " + pkg));
    }
    const ns = 'xmlns:android="http://schemas.android.com/apk/res/android"';
    const actions = { scratch: "Scratch", expense: "Expense", chat: "Assistant" };
    const each = render => Object.entries(actions).map(([id, label]) => render(id, label)).join("\n");
    write("res/values/capture.xml", '<resources>' + each((id, label) =>
      `<string name="capture_${id}">${label}</string>`) + '</resources>');
    write("res/xml/ledger_shortcuts.xml", `<shortcuts ${ns}>` + each(id =>
      `<shortcut android:shortcutId="${id}" android:shortcutShortLabel="@string/capture_${id}">
        <intent android:action="android.intent.action.VIEW" android:targetPackage="${pkg}"
          android:targetClass="${pkg}.MainActivity" android:data="saddlebag://${id}" />
      </shortcut>`) + '</shortcuts>');
    write("res/drawable/ic_scratch.xml", `<vector ${ns} android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
      <path android:fillColor="#ffffff" android:pathData="M3,17.25V21h3.75L17.81,9.94l-3.75,-3.75zM20.71,7.04a1,1 0,0 0,0 -1.41l-2.34,-2.34a1,1 0,0 0,-1.41 0l-1.83,1.83 3.75,3.75z"/></vector>`);
    write("res/xml/capture_widget.xml", `<appwidget-provider ${ns} android:minWidth="240dp" android:minHeight="48dp"
      android:targetCellWidth="4" android:targetCellHeight="1" android:resizeMode="horizontal"
      android:updatePeriodMillis="0" android:initialLayout="@layout/capture_widget" android:widgetCategory="home_screen"/>`);
    write("res/drawable/ledger_bar.xml", `<shape ${ns}><solid android:color="${dev ? "#5835ad" : "#175a48"}"/><corners android:radius="24dp"/></shape>`);
    write("res/layout/capture_widget.xml", `<LinearLayout ${ns} android:layout_width="match_parent" android:layout_height="match_parent"
      android:orientation="horizontal" android:background="@drawable/ledger_bar">` + each(id =>
      `<TextView android:id="@+id/${id}" android:layout_width="0dp" android:layout_weight="1" android:layout_height="match_parent"
        android:gravity="center" android:textColor="#ffffff" android:textStyle="bold" android:textSize="14sp" android:text="@string/capture_${id}"/>`) + '</LinearLayout>');
    return mod;
  }]);
};
