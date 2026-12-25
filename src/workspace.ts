import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import type { MarkdownDocument, RecentViewMode, ThemeMode } from "./types";

const KEY = "tinymd-state-v1";
const DIR = FileSystem.documentDirectory + "documents/";

export type Workspace = {
  documents: MarkdownDocument[];
  categories: string[];
  selectedId: string;
  themeMode: ThemeMode;
  recentViewMode: RecentViewMode;
};

type StoredDocument = Omit<MarkdownDocument, "content"> & {
  content?: string;
  storageUri?: string;
  originalUri?: string;
};

type SavedFile = { uri: string; content?: string };

async function discard(uri: string) {
  try {
    await FileSystem.deleteAsync(uri, { idempotent: true });
  } catch (error) {
    console.warn("Could not remove obsolete TinyMD file", error);
  }
}

export function createWorkspaceStore() {
  let files = new Map<string, SavedFile>();
  let previous = Promise.resolve();
  let revision = 0;

  async function load(): Promise<Workspace | null> {
    if (!(await FileSystem.getInfoAsync(DIR)).exists) {
      await FileSystem.makeDirectoryAsync(DIR, { intermediates: true });
    }
    const raw = await AsyncStorage.getItem(KEY);
    if (raw === null) return null;
    const state: Omit<Workspace, "documents"> & { documents: StoredDocument[] } = JSON.parse(raw);
    const loaded = new Map<string, SavedFile>();
    const documents = await Promise.all(state.documents.map(async (stored) => {
      const { storageUri, originalUri, content, ...doc } = stored;
      if (typeof doc.id !== "string" || typeof doc.title !== "string") throw Error("Invalid document");
      // 1.1 stored the authoritative text inline, even for imported files.
      if (typeof content === "string") {
        if (storageUri?.startsWith(DIR) && /^[^/\\]+\.md$/.test(storageUri.slice(DIR.length))) {
          loaded.set(doc.id, { uri: storageUri });
        }
        return { ...doc, content };
      }
      if (!storageUri?.startsWith(DIR) || !/^note-\d+-\d+\.md$/.test(storageUri.slice(DIR.length))) {
        throw Error("Invalid document path");
      }
      const text = await FileSystem.readAsStringAsync(storageUri);
      loaded.set(doc.id, { uri: storageUri, content: text });
      return { ...doc, content: text };
    }));
    if (new Set(documents.map(doc => doc.id)).size !== documents.length) throw Error("Duplicate document");
    files = loaded;
    return { ...state, documents, categories: state.categories ?? [] };
  }

  async function commit(state: Workspace) {
    // Publish the index only after every changed file is safely written.
    const next = new Map<string, SavedFile>();
    const created: string[] = [];
    const documents: StoredDocument[] = [];
    try {
      for (const { content, ...doc } of state.documents) {
        let file = files.get(doc.id);
        if (file?.content !== content) {
          let uri: string;
          do {
            uri = DIR + "note-" + Date.now() + "-" + (++revision) + ".md";
          } while ((await FileSystem.getInfoAsync(uri)).exists);
          created.push(uri);
          await FileSystem.writeAsStringAsync(uri, content);
          file = { uri, content };
        }
        next.set(doc.id, file);
        documents.push({ ...doc, storageUri: file.uri });
      }
      await AsyncStorage.setItem(KEY, JSON.stringify({ ...state, documents }));
    } catch (error) {
      await Promise.all(created.map(discard));
      throw error;
    }
    const old = files;
    files = next;
    for (const [id, file] of old) {
      if (file.uri !== next.get(id)?.uri) await discard(file.uri);
    }
  }

  function save(state: Workspace) {
    const result = previous.then(() => commit(state));
    previous = result.catch(() => {}); // Keep later saves runnable after a reported failure.
    return result;
  }
  return { load, save };
}
