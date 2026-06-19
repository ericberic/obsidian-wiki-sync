import { TextEncoder as NodeTextEncoder, TextDecoder as NodeTextDecoder } from "util";

if (typeof global.TextEncoder === "undefined") {
  global.TextEncoder = NodeTextEncoder;
}
if (typeof global.TextDecoder === "undefined") {
  global.TextDecoder = NodeTextDecoder as any;
}

export const requestUrl = jest.fn();
export const Platform = { isMobileApp: false };

export class Notice {
  constructor(public message: string) {}
}

export class TAbstractFile {
  path: string = "";
  name: string = "";
}

export class TFile extends TAbstractFile {}
export class TFolder extends TAbstractFile {
  get children(): TAbstractFile[] {
    if (!(this as any)._children) {
      (this as any)._children = [];
    }
    return (this as any)._children;
  }
  set children(val: TAbstractFile[]) {
    (this as any)._children = val;
  }
}

export class Plugin {
  constructor(public app: any, public manifest: any) {}
  loadData = jest.fn().mockResolvedValue({});
  saveData = jest.fn().mockResolvedValue(undefined);
  addRibbonIcon = jest.fn();
  addStatusBarItem = jest.fn().mockReturnValue({ setText: jest.fn() });
  addCommand = jest.fn();
  registerInterval = jest.fn();
  registerEvent = jest.fn();
}

export class PluginSettingTab {
  constructor(public app: any, public plugin: any) {}
  display(): void {}
}

export class Setting {
  constructor(public containerEl: HTMLElement) {}
  setName = jest.fn().mockReturnThis();
  setDesc = jest.fn().mockReturnThis();
  addText = jest.fn().mockReturnThis();
  addToggle = jest.fn().mockReturnThis();
  addTextArea = jest.fn().mockReturnThis();
}
