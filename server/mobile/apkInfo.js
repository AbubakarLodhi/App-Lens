import AppInfoParser from "app-info-parser";

function resolveLabel(info) {
  const application = info.application || {};
  const raw = application.label ?? info.applicationLabel;
  if (Array.isArray(raw)) {
    const first = raw.find((v) => typeof v === "string" && v && !v.startsWith("@"));
    if (first) return first;
  }
  if (typeof raw === "string" && raw && !raw.startsWith("@")) return raw;
  return info.package || info.packageName || "Android app";
}

function resolveLaunchActivity(info, packageName) {
  const application = info.application || {};
  const launchers = Array.isArray(application.launcherActivities)
    ? application.launcherActivities
    : [];

  for (const activity of launchers) {
    const name = activity?.name;
    if (!name) continue;
    return name.startsWith(".") ? `${packageName}${name}` : name;
  }

  const activities = Array.isArray(application.activity)
    ? application.activity
    : application.activity
      ? [application.activity]
      : Array.isArray(application.activities)
        ? application.activities
        : [];

  for (const activity of activities) {
    const name = activity?.$?.["android:name"] || activity?.name;
    const intentFilters = Array.isArray(activity?.["intent-filter"])
      ? activity["intent-filter"]
      : activity?.["intent-filter"]
        ? [activity["intent-filter"]]
        : Array.isArray(activity?.intentFilters)
          ? activity.intentFilters
          : [];

    for (const filter of intentFilters) {
      const actions = Array.isArray(filter?.action) ? filter.action : filter?.action ? [filter.action] : [];
      const categories = Array.isArray(filter?.category)
        ? filter.category
        : filter?.category
          ? [filter.category]
          : Array.isArray(filter?.categories)
            ? filter.categories
            : [];
      const hasMain = actions.some((a) => {
        const n = a?.$?.["android:name"] || a?.name || a;
        return n === "android.intent.action.MAIN";
      });
      const hasLauncher = categories.some((c) => {
        const n = c?.$?.["android:name"] || c?.name || c;
        return n === "android.intent.category.LAUNCHER";
      });
      if (hasMain && hasLauncher && name) {
        return name.startsWith(".") ? `${packageName}${name}` : name;
      }
    }
  }

  return undefined;
}

/**
 * @param {string} apkPath
 */
export async function parseApkInfo(apkPath) {
  const parser = new AppInfoParser(apkPath);
  const info = await parser.parse();

  const packageName = info.package || info.packageName || "";
  if (!packageName) {
    throw new Error("Could not read package name from APK.");
  }

  return {
    packageName,
    versionName: info.versionName,
    versionCode: info.versionCode,
    label: resolveLabel(info),
    launchableActivity: resolveLaunchActivity(info, packageName),
    usesSdk: info.usesSdk,
  };
}
