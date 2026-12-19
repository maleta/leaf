import { app, Menu, shell, type BrowserWindow } from 'electron'
import type { MenuCommand } from '../shared/types.js'

export function buildMenu(handlers: {
  openDialog: (window?: BrowserWindow) => void
  newFile: () => void
  newWindow: () => void
  newWindowTab: () => void
  mergeAllWindows: () => void
  moveTabToNewWindow: () => void
  selectWindowTab: (step: 1 | -1) => void
  /** 1-based position among the window's file tabs. */
  showTab: (position: number) => void
  /** 1-based position among the native window tabs. */
  showWindowTab: (position: number) => void
  send: (command: MenuCommand) => void
}): void {
  const send = (command: MenuCommand) => () => handlers.send(command)
  const positions = [1, 2, 3, 4, 5, 6, 7, 8, 9]

  const menu = Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: send('toggle-settings') },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    },
    {
      label: 'File',
      submenu: [
        { label: 'New File', accelerator: 'CmdOrCtrl+N', click: () => handlers.newFile() },
        { label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => handlers.newWindow() },
        {
          label: 'New Window Tab',
          accelerator: 'CmdOrCtrl+Alt+N',
          click: () => handlers.newWindowTab()
        },
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: () => handlers.openDialog() },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('save') },
        { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: send('save-as') },
        { label: 'Reload from Disk', accelerator: 'CmdOrCtrl+R', click: send('reload-file') },
        { type: 'separator' },
        { label: 'Close Tab', accelerator: 'CmdOrCtrl+W', click: send('close-tab') },
        { role: 'close', accelerator: 'CmdOrCtrl+Shift+W' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'Find',
      submenu: [
        { label: 'Find…', accelerator: 'CmdOrCtrl+F', click: send('find') },
        // Control on macOS too, where ⌘H hides the app.
        { label: 'Find and Replace…', accelerator: 'Ctrl+H', click: send('replace') },
        { type: 'separator' },
        {
          label: 'Find in All Open Files…',
          accelerator: 'CmdOrCtrl+Shift+F',
          click: send('find-everywhere')
        },
        {
          label: 'Replace in All Open Files…',
          accelerator: 'Ctrl+Shift+H',
          click: send('replace-everywhere')
        }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Toggle File Tree', accelerator: 'CmdOrCtrl+B', click: send('toggle-tree') },
        { label: 'Toggle Split Editor', accelerator: 'CmdOrCtrl+E', click: send('toggle-split') },
        { type: 'separator' },
        { label: 'Bigger Text', accelerator: 'CmdOrCtrl+Plus', click: send('zoom-in') },
        { label: 'Smaller Text', accelerator: 'CmdOrCtrl+-', click: send('zoom-out') },
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: send('zoom-reset') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    },
    {
      role: 'windowMenu',
      submenu: [
        { label: 'Show Next Tab', accelerator: 'Ctrl+Tab', click: send('next-tab') },
        { label: 'Show Previous Tab', accelerator: 'Ctrl+Shift+Tab', click: send('previous-tab') },
        {
          label: 'Show Tab',
          submenu: positions.map((position) => ({
            label: `Tab ${position}`,
            accelerator: `CmdOrCtrl+${position}`,
            click: () => handlers.showTab(position)
          }))
        },
        { type: 'separator' },
        {
          label: 'Show Next Window Tab',
          accelerator: 'CmdOrCtrl+Shift+]',
          click: () => handlers.selectWindowTab(1)
        },
        {
          label: 'Show Previous Window Tab',
          accelerator: 'CmdOrCtrl+Shift+[',
          click: () => handlers.selectWindowTab(-1)
        },
        {
          label: 'Show Window Tab',
          submenu: positions.map((position) => ({
            label: `Window Tab ${position}`,
            accelerator: `CmdOrCtrl+Alt+${position}`,
            click: () => handlers.showWindowTab(position)
          }))
        },
        { label: 'Move Window Tab to New Window', click: () => handlers.moveTabToNewWindow() },
        { label: 'Merge All Windows', click: () => handlers.mergeAllWindows() },
        { type: 'separator' },
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' }
      ]
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'vue-stream-markdown on GitHub',
          click: () => shell.openExternal('https://github.com/jinghaihan/vue-stream-markdown')
        }
      ]
    }
  ])

  Menu.setApplicationMenu(menu)
}
