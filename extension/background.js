// OpenChat mikrofon kısayolu — arka plan (service worker).
// Tarayıcı komutu (genel kısayol) gelince, açık OpenChat sekmelerindeki content script'e iletir.
// İzin: yalnızca openchatt.vercel.app (host_permissions); başka site, geçmiş veya veri okunmaz.
const OPENCHAT_URLS = ['https://openchatt.vercel.app/*'];
const COMMANDS = ['toggle-mic', 'mic-on', 'mic-off'];

async function handleCommand(cmd) {
  if (!COMMANDS.includes(cmd)) return 0;
  const tabs = await chrome.tabs.query({ url: OPENCHAT_URLS });
  let sent = 0;
  for (const tab of tabs) {
    try { await chrome.tabs.sendMessage(tab.id, { type: 'openchat-cmd', cmd }); sent++; } catch (e) { /* sekme hazır değil */ }
  }
  return sent;
}

chrome.commands.onCommand.addListener(handleCommand);
