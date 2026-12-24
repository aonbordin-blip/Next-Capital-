import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FirebaseProvider } from './contexts/FirebaseContext';

// Safely mount React application
const rootEl = document.getElementById('root');
if (rootEl) {
  try {
    const root = createRoot(rootEl);
    root.render(
      <ErrorBoundary>
        <FirebaseProvider>
          <App />
        </FirebaseProvider>
      </ErrorBoundary>
    );
  } catch (err) {
    console.error('Fatal mount error:', err);
    rootEl.replaceChildren();
    const wrapper = document.createElement('div');
    wrapper.className = 'min-h-screen flex items-center justify-center font-sans p-6 bg-[#cae8fe]';

    const card = document.createElement('div');
    card.className = 'bg-white rounded-[20px] p-8 max-w-[400px] w-full shadow-lg text-center';

    const title = document.createElement('h2');
    title.className = 'text-[18px] font-bold text-slate-900 mb-2';
    title.textContent = 'Next Capital MotoLease';

    const desc = document.createElement('p');
    desc.className = 'text-[13px] text-slate-500 mb-4';
    desc.textContent = 'กำลังรีเฟรชระบบ กรุณากดปุ่มเพื่อโหลดข้อมูลใหม่';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'bg-sky-600 text-white border-0 rounded-[10px] px-5 py-2.5 font-bold text-[13px] cursor-pointer';
    button.textContent = 'รีเฟรชหน้าเว็บใหม่';
    button.addEventListener('click', () => {
      if (window.caches) {
        window.caches
          .keys()
          .then((keys) => Promise.all(keys.map((k) => window.caches.delete(k))))
          .finally(() => window.location.reload());
      } else {
        window.location.reload();
      }
    });

    card.append(title, desc, button);
    wrapper.appendChild(card);
    rootEl.appendChild(wrapper);
  }
}
