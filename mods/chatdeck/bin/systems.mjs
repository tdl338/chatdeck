// What Chatdeck says on each operating system (lib/setup.js, lib/awake.js). Only words and commands; docs/GETTING-STARTED.md says the same at more length.
export const REPO = 'tdl338/chatdeck' // where updates come from (bin/update.mjs)
export const SYSTEMS = {
  win32: {
    name: 'Windows', guide: 'set-up-on-windows', where: 'PowerShell',
    install: { node: 'winget install OpenJS.NodeJS.LTS', git: 'winget install Git.Git', claude: 'irm https://claude.ai/install.ps1 | iex' },
    awake: ['Open Settings > System > Power & battery (or Power), then the screen and sleep times. For plugged in, set the screen to 5 or 10 minutes, and sleep and hibernate to Never.'],
    open: { label: 'Open Windows settings', run: ['explorer', ['ms-settings:powersleep']] },
  },
  darwin: {
    name: 'Mac', guide: 'set-up-on-a-mac', where: 'Terminal',
    install: { node: null, git: 'xcode-select --install', claude: 'curl -fsSL https://claude.ai/install.sh | bash' },
    awake: ['Open System Settings > Lock Screen. Let the display turn off after 5 or 10 minutes on the power adapter.', 'Then turn on "Prevent automatic sleeping when the display is off". On a MacBook it is under Battery > Options, on other Macs under Energy.'],
    open: { label: 'Open System Settings', run: ['open', ['-b', 'com.apple.systempreferences']] },
  },
  linux: {
    name: 'Linux', guide: 'set-up-on-linux', where: 'a terminal',
    install: { node: null, git: null, claude: 'curl -fsSL https://claude.ai/install.sh | bash' },
    awake: ['Open your system\'s Settings > Power. Set Screen Blank to 5 or 10 minutes, and turn Automatic Suspend off for plugged in. Desktops other than GNOME have the same two choices under other names.'],
    open: { label: 'Open Power settings', run: ['gnome-control-center', ['power']], gnome: true },
  },
}
export const systemOf = (platform) => (platform === 'macos' ? 'darwin' : platform === 'windows' ? 'win32' : SYSTEMS[platform] ? platform : 'linux')
/** The command that installs something on a system, or null: there is a web page for it. */
export const installLine = (os, what) => SYSTEMS[os].install[what] || null
/** The part of the guide for a system. */
export const guideFor = (os) => 'https://github.com/' + REPO + '/blob/main/docs/GETTING-STARTED.md#' + SYSTEMS[os].guide
