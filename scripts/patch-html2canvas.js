import fs from 'fs';
import path from 'path';

const filesToPatch = [
  'node_modules/html2canvas/dist/html2canvas.esm.js',
  'node_modules/html2canvas/dist/html2canvas.js',
  'node_modules/html2canvas/dist/html2canvas.min.js',
];

for (const relPath of filesToPatch) {
  const fullPath = path.resolve(relPath);
  if (fs.existsSync(fullPath)) {
    let content = fs.readFileSync(fullPath, 'utf8');
    const regex = /throw new Error\(\s*["']Attempting to parse an unsupported color function[^)]+\)/g;
    if (regex.test(content)) {
      content = content.replace(regex, 'return 0');
      fs.writeFileSync(fullPath, content);
      console.log(`Successfully patched: ${relPath}`);
    }
  }
}

// Prune unused platform/legacy/source-map bloat in node_modules so Cloud Run production builds stay compact (<250MB)
const prunePaths = [
  'node_modules/@napi-rs',
  'node_modules/tesseract.js-core',
  'node_modules/tesseract.js/docs',
  'node_modules/tesseract.js/examples',
  'node_modules/firebase/compat',
  'node_modules/firebase/firebase-compat.js',
  'node_modules/@firebase/ai',
  'node_modules/@firebase/analytics',
  'node_modules/@firebase/app-check',
  'node_modules/@firebase/crashlytics',
  'node_modules/@firebase/data-connect',
  'node_modules/@firebase/functions',
  'node_modules/@firebase/messaging',
  'node_modules/@firebase/performance',
  'node_modules/@firebase/remote-config',
  'node_modules/@firebase/storage',
  'node_modules/@firebase/app-compat',
  'node_modules/@firebase/auth-compat',
  'node_modules/@firebase/database-compat',
  'node_modules/@firebase/firestore-compat',
  'node_modules/@firebase/analytics-compat',
  'node_modules/@firebase/app-check-compat',
  'node_modules/@firebase/functions-compat',
  'node_modules/@firebase/installations-compat',
  'node_modules/@firebase/messaging-compat',
  'node_modules/@firebase/performance-compat',
  'node_modules/@firebase/remote-config-compat',
  'node_modules/@firebase/storage-compat',
  'node_modules/@firebase/firestore/dist/intermediate',
  'node_modules/@firebase/firestore/dist/lite',
  'node_modules/@firebase/firestore/dist/firestore',
  'node_modules/@firebase/auth/dist/web-extension-esm',
  'node_modules/@firebase/auth/dist/web-extension-cjs',
  'node_modules/@firebase/auth/dist/cordova',
  'node_modules/@firebase/auth/dist/rn',
  'node_modules/@firebase/auth/dist/browser-cjs',
  'node_modules/@firebase/auth/dist/node-esm',
  'node_modules/@firebase/auth/dist/node',
  'node_modules/@firebase/database/dist/node-esm',
  'node_modules/@firebase/database/dist/index.node.cjs.js',
  'node_modules/@firebase/database/dist/index.cjs.js',
  'node_modules/@firebase/database/dist/index.standalone.js',
  'node_modules/pdfjs-dist/legacy',
  'node_modules/pdfjs-dist/web',
  'node_modules/pdfjs-dist/build/pdf.worker.mjs',
  'node_modules/lucide-react/dist/umd',
  'node_modules/lucide-react/dist/cjs',
  'node_modules/lucide-react/dist/lucide-react.suffixed.d.ts',
  'node_modules/lucide-react/dist/lucide-react.prefixed.d.ts',
  'node_modules/lucide-react/dynamicIconImports.d.ts',
  'node_modules/lucide-react/dynamic.d.ts',
  'node_modules/recharts/umd',
  'node_modules/recharts/lib',
  'node_modules/xlsx/dist',
  'node_modules/xlsx/formats.png',
  'node_modules/xlsx/legend.png',
  'node_modules/framer-motion/dist/cjs',
  'node_modules/framer-motion/dist/framer-motion.dev.js',
  'node_modules/zlibjs',
  // Unused Firebase Admin SDK / GCP / OpenTelemetry browser & OTLP packages (server uses firebase-admin/app + firebase-admin/firestore only)
  'node_modules/@google-cloud/storage',
  'node_modules/firebase-admin/lib/app-check',
  'node_modules/firebase-admin/lib/auth',
  'node_modules/firebase-admin/lib/data-connect',
  'node_modules/firebase-admin/lib/database',
  'node_modules/firebase-admin/lib/eventarc',
  'node_modules/firebase-admin/lib/extensions',
  'node_modules/firebase-admin/lib/functions',
  'node_modules/firebase-admin/lib/installations',
  'node_modules/firebase-admin/lib/machine-learning',
  'node_modules/firebase-admin/lib/messaging',
  'node_modules/firebase-admin/lib/phone-number-verification',
  'node_modules/firebase-admin/lib/project-management',
  'node_modules/firebase-admin/lib/remote-config',
  'node_modules/firebase-admin/lib/security-rules',
  'node_modules/firebase-admin/lib/storage',
  'node_modules/@opentelemetry/semantic-conventions/build/esnext',
  'node_modules/@opentelemetry/semantic-conventions/build/esm',
  'node_modules/@opentelemetry/browser-instrumentation',
  'node_modules/@opentelemetry/otlp-transformer',
  'node_modules/@opentelemetry/exporter-logs-otlp-http',
  'node_modules/@opentelemetry/exporter-trace-otlp-proto',
  'node_modules/@opentelemetry/otlp-exporter-base',
  'node_modules/@opentelemetry/instrumentation-fetch',
  'node_modules/@opentelemetry/instrumentation-xml-http-request',
  'node_modules/@opentelemetry/instrumentation-document-load',
  'node_modules/@opentelemetry/instrumentation-user-interaction',
  'node_modules/@opentelemetry/sdk-trace-web',
  'node_modules/@opentelemetry/sdk-metrics',
  'node_modules/@opentelemetry/sdk-logs',
  // Unused PDF.js optional cmaps/fonts/wasm & codepage source chunks & unused html2canvas/firestore extras
  'node_modules/pdfjs-dist/cmaps',
  'node_modules/pdfjs-dist/standard_fonts',
  'node_modules/pdfjs-dist/wasm',
  'node_modules/codepage/bits',
  'node_modules/codepage/dist',
  'node_modules/html2canvas/dist/lib',
  'node_modules/html2canvas/dist/html2canvas.js',
  'node_modules/html2canvas/dist/html2canvas.min.js',
  'node_modules/@firebase/firestore/dist/pipelines_extra_lib.txt',
];

if (process.argv.includes('--clean-cache')) {
  prunePaths.push('node_modules/.vite', 'node_modules/.vite-temp');
}

for (const relPath of prunePaths) {
  const fullPath = path.resolve(relPath);
  if (fs.existsSync(fullPath)) {
    fs.rmSync(fullPath, { recursive: true, force: true });
  }
}

// Remove unused react-dom SSR & profiling bundles (SPA uses react-dom-client only)
const reactDomCjs = path.resolve('node_modules/react-dom/cjs');
if (fs.existsSync(reactDomCjs)) {
  for (const entry of fs.readdirSync(reactDomCjs)) {
    if (
      entry.startsWith('react-dom-server') ||
      entry.startsWith('react-dom-profiling')
    ) {
      fs.rmSync(path.join(reactDomCjs, entry), { force: true });
    }
  }
}

// Remove unused ES2018 / minified / ES5 duplicate builds in web-streams-polyfill/dist
const webStreamsDist = path.resolve('node_modules/web-streams-polyfill/dist');
if (fs.existsSync(webStreamsDist)) {
  for (const entry of fs.readdirSync(webStreamsDist)) {
    if (
      entry.includes('.es2018.') ||
      entry.includes('.min.') ||
      entry.includes('.es6.')
    ) {
      fs.rmSync(path.join(webStreamsDist, entry), { force: true });
    }
  }
}

// Remove standalone CDN bundles in node_modules/firebase/ (firebase-*.js), keeping subpath ESM packages
const firebaseRoot = path.resolve('node_modules/firebase');
if (fs.existsSync(firebaseRoot)) {
  for (const entry of fs.readdirSync(firebaseRoot)) {
    if (entry.startsWith('firebase-') && entry.endsWith('.js')) {
      fs.rmSync(path.join(firebaseRoot, entry), { force: true });
    }
  }
}

// Remove unused RN/Node bundles in @firebase/firestore/dist and all *.map source maps inside node_modules
const firestoreDist = path.resolve('node_modules/@firebase/firestore/dist');
if (fs.existsSync(firestoreDist)) {
  for (const entry of fs.readdirSync(firestoreDist)) {
    if (
      entry.endsWith('.rn.js') ||
      entry.endsWith('.node.cjs.js') ||
      entry.endsWith('.node.mjs') ||
      entry.endsWith('.cjs.js')
    ) {
      fs.rmSync(path.join(firestoreDist, entry), { force: true });
    }
  }
}

function removeMaps(dir) {
  if (!fs.existsSync(dir)) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '.bin') continue;
      removeMaps(full);
    } else if (entry.isFile() && entry.name.endsWith('.map')) {
      try {
        fs.unlinkSync(full);
      } catch {
        // ignore
      }
    }
  }
}

removeMaps(path.resolve('node_modules'));
