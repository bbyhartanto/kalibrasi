chrome.runtime.onInstalled.addListener(async () => {
  try {
    if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    }
  } catch {
    // Ignore on unsupported Chrome versions
  }
});

async function notifyTabChanged(tab) {
  if (!tab) return;
  try {
    await chrome.runtime.sendMessage({
      type: 'TAB_CHANGED',
      url: tab.url || '',
      title: tab.title || '',
    });
  } catch {
    // Side panel may not be open
  }
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    await notifyTabChanged(tab);
  } catch {
    // Tab may have closed
  }
});

chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
  if (tab?.active && (changeInfo.url || changeInfo.status === 'complete')) {
    await notifyTabChanged(tab);
  }
});
