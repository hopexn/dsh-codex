window.__ModuleLoader__.load({
  id: '@local/dsh-codex',
  factory(require) {
    const {
      createElement: h,
      cloneElement,
      Component,
      Fragment,
      createContext,
      useContext,
      useState,
      useEffect,
      useLayoutEffect,
      useMemo,
      useRef,
      useId,
      useSyncExternalStore,
    } = require('react')
    // @include base
    // @include primitives
    // @include styles
    // @include markdown
    // @include review
    // @include integration
    // @include cross-review
    // @include tools
    // @include intent
    // @include handoff
    // @include conversation
    // @include sessions
    // @include projects
    // @include models
    // @include templates
    // @include menus
    // @include instructions
    // @include diagnostics
    // @include usage-cost
    // @include usage
    // @include settings
    // @include account
    // @include skill-install
    // @include commands
    // @include composer
    // @include questions
    // @include timeline
    // @include mcp
    // @include references
    // @include drafts
    // @include native
    // @include transport
    // @include page
    // @include i18n

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        hostContext = ctx
        localeService = ctx.locale
        subscribeTheme = (notify) => ctx.on('theme/change', notify)
        questionSlots = ctx.slots
        ctx.effect(
          () =>
            ctx.locale.register(
              'codex',
              Object.fromEntries(
                Object.keys(languages).map((id) => [id, { nav: 'Codex' }]),
              ),
            ),
          'codex: locale',
        )
        if (ui.Switch) {
          ctx.slots.inject('settings.section', () =>
            ctx.slots.register(
              {
                name: 'settings.section',
                id: panel,
                order: 85,
                label: () => 'Codex',
                inject: () => ({}),
              },
              HostSettings,
            ),
          )
          ctx.slots.inject('settings.section.icon', () =>
            ctx.slots.register(
              {
                name: 'settings.section.icon',
                id: panel,
              },
              CodexIcon,
            ),
          )
        }
        let native
        ctx.inject?.(
          [
            'slots',
            'layout',
            'sidebarRight',
            'sidebarRightTabs',
            'uiWorkspace',
            'workspaces',
            'sessions',
          ],
          (scope) => {
            if (
              !scope.sidebarRight.mounted?.getSnapshot ||
              !scope.sidebarRight.tabsIn ||
              !scope.uiWorkspace.openWorkspace
            )
              return
            scope.slots.inject('shell.overlay', () =>
              scope.slots.inject('conversation.hero.frame', function* () {
                const tools = nativeTools(
                  scope,
                  require('react-dom').createPortal,
                )
                yield scope.slots.register(
                  {
                    name: 'shell.overlay',
                    id: panel,
                    children: {
                      [dockSlot]: { kind: 'single', scope: 'session' },
                      [timelineSlot]: { kind: 'single', scope: 'session' },
                    },
                  },
                  tools.Root,
                )
                yield registerTimelineDock(scope.slots)
                yield scope.slots.register(
                  { name: 'conversation.hero.frame', id: panel, order: -100 },
                  tools.Frame,
                )
                native = tools
                yield () => {
                  native = null
                }
              }),
            )
          },
        )
        ctx.slots.inject('main', () =>
          ctx.slots.register(
            { name: 'main', key: panel, locale: 'codex', inject: () => ({}) },
            ({ renderFactorySlot }) =>
              native
                ? h(native.Target)
                : h(Page, {
                    renderFactorySlot,
                    workspaces: ctx.get?.('workspaces'),
                  }),
          ),
        )
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: panel,
              order: 21,
              locale: 'codex',
              label: () => 'Codex',
            },
            CodexIcon,
          ),
        )
      },
    }
  },
})
