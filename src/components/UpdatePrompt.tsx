import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * Shows a small banner when the app is ready to work offline, and when a
 * new version has been deployed. The new version only loads when you tap
 * "Reload", so it never interrupts a recipe you're editing.
 */
export default function UpdatePrompt() {
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      // Look for a new version every hour while the app is open.
      if (registration) setInterval(() => void registration.update(), 60 * 60 * 1000);
    },
  });

  if (!offlineReady && !needRefresh) return null;

  return (
    <div className="toast" role="status">
      <span>{needRefresh ? 'A new version of the app is available.' : 'The app is now ready to work offline.'}</span>
      {needRefresh && (
        <button type="button" className="primary" onClick={() => updateServiceWorker(true)}>Reload</button>
      )}
      <button
        type="button"
        onClick={() => {
          setOfflineReady(false);
          setNeedRefresh(false);
        }}
      >
        {needRefresh ? 'Later' : 'OK'}
      </button>
    </div>
  );
}
