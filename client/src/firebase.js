// Firebase for CobroFlow: App Check, Auth, Firestore (offline-first), Remote Config and Firebase AI Logic.
// These web config values are public identifiers, not secrets; App Check + Auth + rules protect the data.
import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import { getRemoteConfig, fetchAndActivate, getValue } from 'firebase/remote-config';
import { getAI, GoogleAIBackend } from 'firebase/ai';
import { POLICY } from './rules.js';

export const firebaseConfig = {
  apiKey: 'AIzaSyD7HGqgRQ78Xa86SHAN-q66GNZ14R57LwQ',
  authDomain: 'cobroflow-65587.firebaseapp.com',
  projectId: 'cobroflow-65587',
  storageBucket: 'cobroflow-65587.firebasestorage.app',
  messagingSenderId: '536194283532',
  appId: '1:536194283532:web:890834f2ca43b3e3d8d629',
};
const RECAPTCHA_SITE_KEY = '6LcXJzouAAAAAIulU-PzKJ7i5V0a5hcC7lHg805w';

export const app = initializeApp(firebaseConfig);
try {
  // Every Firebase AI Logic call carries a reCAPTCHA Enterprise attestation (enforced in the console).
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY), isTokenAutoRefreshEnabled: true });
} catch { /* already initialised */ }

export const auth = getAuth(app);
export const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
export const ai = getAI(app, { backend: new GoogleAIBackend() });

/** Signs the business in (anonymous account, upgradeable later). Resolves with the uid. */
export function ensureUser() {
  return new Promise((resolve, reject) => {
    const off = onAuthStateChanged(auth, (u) => {
      if (u) { off(); resolve(u.uid); }
    });
    if (!auth.currentUser) signInAnonymously(auth).catch((e) => { off(); reject(e); });
  });
}

/** Settings that change without a new build (Remote Config). In-app defaults first. */
export const settings = {
  cloudModel: 'gemini-3.5-flash-lite',
  deepModel: 'gemini-3.5-flash',
  deviceEnabled: true,
  replyConfidenceFloor: 0.7,
  cloudImages: true,
  maxDeviceChars: 600,
  source: 'defaults',
};
const RC_DEFAULTS = {
  cobro_cloud_model: settings.cloudModel,
  cobro_deep_model: settings.deepModel,
  cobro_device_enabled: 'true',
  cobro_reply_confidence_floor: String(settings.replyConfidenceFloor),
  cobro_cloud_images_allowed: 'true',
  cobro_max_device_chars: String(settings.maxDeviceChars),
  cobro_cooldown_days: String(POLICY.cooldownDays),
  cobro_quiet_start: String(POLICY.quietStart),
  cobro_quiet_end: String(POLICY.quietEnd),
};
const within = (v, lo, hi, d) => (Number.isFinite(v) && v >= lo && v <= hi ? v : d);
const MODEL_RE = /^gemini-[\w.-]+$/;

export async function loadRemoteConfig() {
  try {
    const rc = getRemoteConfig(app);
    rc.settings.minimumFetchIntervalMillis = 30 * 60 * 1000;
    rc.defaultConfig = RC_DEFAULTS;
    await fetchAndActivate(rc);
    const s = (k) => getValue(rc, k).asString();
    const n = (k) => getValue(rc, k).asNumber();
    if (MODEL_RE.test(s('cobro_cloud_model'))) settings.cloudModel = s('cobro_cloud_model');
    if (MODEL_RE.test(s('cobro_deep_model'))) settings.deepModel = s('cobro_deep_model');
    settings.deviceEnabled = getValue(rc, 'cobro_device_enabled').asBoolean();
    settings.replyConfidenceFloor = within(n('cobro_reply_confidence_floor'), 0.3, 0.95, settings.replyConfidenceFloor);
    settings.cloudImages = getValue(rc, 'cobro_cloud_images_allowed').asBoolean();
    settings.maxDeviceChars = within(n('cobro_max_device_chars'), 200, 4000, settings.maxDeviceChars);
    POLICY.cooldownDays = within(n('cobro_cooldown_days'), 1, 14, POLICY.cooldownDays);
    POLICY.quietStart = within(n('cobro_quiet_start'), 17, 23, POLICY.quietStart);
    POLICY.quietEnd = within(n('cobro_quiet_end'), 5, 10, POLICY.quietEnd);
    settings.source = getValue(rc, 'cobro_cloud_model').getSource() === 'remote' ? 'remote' : 'defaults';
  } catch {
    settings.source = 'defaults';
  }
  return settings.source;
}
