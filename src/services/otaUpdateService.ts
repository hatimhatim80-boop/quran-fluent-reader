/**
 * OTA Update Service — تحديث كود التطبيق داخل APK بدون إعادة بناء.
 * يستخدم @capgo/capacitor-updater لتحميل وتطبيق حزم الويب الجديدة.
 * يدعم rollback تلقائي إذا فشل الإقلاع.
 *
 * تحسينات:
 * - cache-bust للـ manifest والـ zip
 * - fetch no-store + headers no-cache
 * - رسائل أوضح لأخطاء الشبكة/SSL/CORS
 */

import { Capacitor } from "@capacitor/core";

export type OTAPhase = "checking" | "downloading" | "installing" | "done" | "error" | "up-to-date";

export interface OTAProgress {
  phase: OTAPhase;
  message: string;
}

interface OTAManifest {
  version: string;
  url: string;
  updatedAt: string;
  notes?: string;
}

const OTA_MANIFEST_URL = "https://raw.githubusercontent.com/hatimhatim80-boop/quran-fluent-reader/main/public/updates/ota-manifest.json";
const BUILTIN_VERSION = import.meta.env.VITE_OTA_BUNDLE_VERSION || "0";
const OTA_PENDING_KEY = "ota_pending_version";
const OTA_VERSION_KEY = "ota_current_version";

function withCacheBust(url: string): string {
  try {
    const u = new URL(url);
    u.searchParams.set("t", String(Date.now()));
    return u.toString();
  } catch {
    const sep = url.includes("?") ? "&" : "?";
    return `${url}${sep}t=${Date.now()}`;
  }
}

function compareVersions(a: string, b: string): number {
  const first = a.split(".").map(Number), second = b.split(".").map(Number);
  for (let i = 0; i < Math.max(first.length, second.length); i++) {
    const diff = (first[i] || 0) - (second[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function explainStatus(status: number, url: string): string {
  if (status === 404) return `404 الملف غير موجود: ${url}`;
  if (status === 403) return `403 ممنوع الوصول: ${url}`;
  if (status === 401) return `401 غير مصرح: ${url}`;
  if (status >= 500) return `${status} خطأ سيرفر: ${url}`;
  return `${status} فشل تحميل: ${url}`;
}

/** Version stamp of the web bundle packaged in this build ("0" in dev). */
export function getBuiltinBundleVersion(): string {
  return BUILTIN_VERSION;
}

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

export function getCurrentOTAVersion(): string {
  try { return localStorage.getItem(OTA_VERSION_KEY) || BUILTIN_VERSION; } catch { return BUILTIN_VERSION; }
}

/**
 * Initialize OTA: notify the plugin that the app booted successfully.
 * Call this once at app startup.
 */
export async function initOTA(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const { CapacitorUpdater } = await import("@capgo/capacitor-updater");
    // Only the actually running bundle is marked installed; a failed set or rollback must not lie about the version.
    await CapacitorUpdater.notifyAppReady();
    try {
      const current = await CapacitorUpdater.current();
      const version = current.bundle?.version;
      localStorage.setItem(OTA_VERSION_KEY, version && version !== "builtin" ? version : BUILTIN_VERSION);
      localStorage.removeItem(OTA_PENDING_KEY);
    } catch { /* Storage may be unavailable, do not block opening. */ }
  } catch {
    // ignore
  }
}

/**
 * Check for OTA updates, download, apply, and reload.
 */
export async function checkOTAUpdate(onProgress?: (p: OTAProgress) => void): Promise<boolean> {
  const report = (p: OTAProgress) => onProgress?.(p);

  if (!isNativeApp()) {
    report({ phase: "error", message: "OTA متاح فقط في التطبيق الأصلي (APK)" });
    return false;
  }

  try {
    const { CapacitorUpdater } = await import("@capgo/capacitor-updater");

    // 1) Fetch manifest (no-store + cache-bust)
    report({ phase: "checking", message: "التحقق من تحديث الواجهة..." });

    let res: Response;
    try {
      res = await fetch(withCacheBust(OTA_MANIFEST_URL), {
        cache: "no-store",
        headers: {
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
        },
      });
    } catch (e: any) {
      throw new Error(`Failed to fetch (Network/SSL/CORS): ${e?.message || "Failed to fetch"}`);
    }

    if (!res.ok) throw new Error(explainStatus(res.status, OTA_MANIFEST_URL));

    const manifest: OTAManifest = await res.json();
    if (!manifest?.version || !manifest?.url) {
      throw new Error("صيغة ota-manifest.json غير صحيحة: يجب وجود version و url");
    }

    const currentVersion = getCurrentOTAVersion();
    if (manifest.version === currentVersion || (manifest.version.split(".").every(part => /^\d+$/.test(part)) && currentVersion.split(".").every(part => /^\d+$/.test(part)) && compareVersions(manifest.version, currentVersion) <= 0)) {
      report({ phase: "up-to-date", message: "لا يوجد تحديث جديد ✓" });
      return false;
    }

    // 2) Download bundle (cache-bust للـ zip أيضًا)
    report({ phase: "downloading", message: `جارٍ تنزيل التحديث (${manifest.version})...` });

    const bundle = await CapacitorUpdater.download({
      url: withCacheBust(manifest.url),
      version: manifest.version,
    });

    // 3) Apply and reload
    report({ phase: "installing", message: "جارٍ تطبيق التحديث..." });
    try { localStorage.setItem(OTA_PENDING_KEY, manifest.version); } catch {}
    // set() switches the native bundle and performs its own reload. A second
    // window.reload races that switch and can return a blank/mixed screen.
    await CapacitorUpdater.set(bundle);
    report({ phase: "done", message: `تم تنزيل التحديث ${manifest.version}، جارٍ إعادة فتح التطبيق` });

    return true;
  } catch (error: any) {
    try { localStorage.removeItem(OTA_PENDING_KEY); } catch {}
    report({
      phase: "error",
      message: `فشل التحديث: ${error?.message || "خطأ غير معروف"}`,
    });
    return false;
  }
}
