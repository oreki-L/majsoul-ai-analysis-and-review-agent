'use strict';
if (typeof importScripts === 'function') {
  importScripts('background.js', 'match-completion-inbox.js', 'postgame-review.js', 'review-summary.js', 'chat/delivery.js', 'chat/integrations.js');
}

const chatExt = MJBrowserApi.get();
const completionInbox = MJHistoryStorage.enableCompletionInbox(MJMatchCompletionInbox);
const readReviewSummary = MJReviewSummary.create({
  listDiscussions: async () => { await trustedStorage; await discussionReady; return discussions.list(); },
  readHistory: async () => {
    await trustedStorage;
    const { roundHistoryV1 } = await chatExt.storage.local.get('roundHistoryV1');
    return Array.isArray(roundHistoryV1) ? roundHistoryV1 : [];
  },
});
const chatIntegrations = chatExt.alarms && MJChatIntegrations.create({ storage: chatExt.storage.local,
  storageReady: trustedStorage, completionInbox, readReviewSummary, deliveryApi: MJChatDelivery, indexedDB: globalThis.indexedDB,
  fetchRequest: (...args) => fetch(...args), permissions: chatExt.permissions, alarms: chatExt.alarms, runtime: chatExt.runtime });
if (chatIntegrations) {
  chatIntegrations.ready().catch(() => {});
  chatExt.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chatExt.runtime.id || typeof message?.type !== 'string' || !message.type.startsWith('chat:')) return;
    chatIntegrations.handle(message, {
      sender,
      game: sender.tab && sender.frameId === 0 && sender.url?.startsWith('https://game.maj-soul.com/') &&
        (!sender.origin || sender.origin === 'https://game.maj-soul.com'),
      optionsPage: MJBrowserApi.isOptionsSender(sender),
    }).then(respond);
    return true;
  });
}
