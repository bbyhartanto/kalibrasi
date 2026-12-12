chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    chrome.runtime.sendMessage({
      type: 'TAB_CHANGED',
      url: tab.url || '',
      title: tab.title || '',
    }).catch(() => {});
  } catch {
    // Side panel may not be open
  }
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (tab.active && (changeInfo.url || changeInfo.status === 'complete')) {
    chrome.runtime.sendMessage({
      type: 'TAB_CHANGED',
      url: tab.url || '',
      title: tab.title || '',
    }).catch(() => {});
  }
});
