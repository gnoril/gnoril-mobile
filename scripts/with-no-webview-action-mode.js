const { withMainActivity } = require('@expo/config-plugins');

const HOOK_MARKER = 'gnoril-suppress-action-mode';

const KOTLIN_HOOK = `
    // ${HOOK_MARKER}: hide native OS floating text-selection toolbar (Copy, Web Search, Share, etc.)
    override fun onActionModeStarted(mode: android.view.ActionMode?) {
        super.onActionModeStarted(mode)
        mode?.menu?.clear()
        mode?.finish()
    }
`;

module.exports = function withNoWebViewActionMode(config) {
  return withMainActivity(config, (cfg) => {
    const src = cfg.modResults.contents;
    if (src.includes(HOOK_MARKER)) return cfg;
    const lastBrace = src.lastIndexOf('}');
    if (lastBrace === -1) return cfg;
    cfg.modResults.contents = src.slice(0, lastBrace) + KOTLIN_HOOK + '}\n';
    return cfg;
  });
};
