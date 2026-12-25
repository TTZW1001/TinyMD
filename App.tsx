import React, {
  useRef,
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  Alert,
  AppState,
  Animated,
  Easing,
  Image,
  KeyboardAvoidingView,
  Keyboard,
  Linking,
  Modal,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TextInputSelectionChangeEventData,
  useWindowDimensions,
  View,
} from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { createWorkspaceStore } from "./src/workspace";

import { markdownToHtml, SimpleMarkdown } from "./src/components/SimpleMarkdown";
import { sampleDocuments } from "./src/data/sampleDocs";
import { palettes } from "./src/theme";
import type { Palette } from "./src/theme";
import type {
  EditorMode,
  MarkdownDocument,
  RecentViewMode,
  TabKey,
  ThemeMode,
} from "./src/types";

const EXPORTS_DIR = `${FileSystem.cacheDirectory ?? FileSystem.documentDirectory ?? ""}exports/`;

type ExportFormat = "md" | "pdf";

const APP_VERSION = "1.2.9";
const PROJECT_URL = "https://github.com/TTZW1001/TinyMD";
const GITHUB_MARK_LIGHT_URL = "https://github.githubassets.com/favicons/favicon.png";
const GITHUB_MARK_DARK_URL = "https://github.githubassets.com/favicons/favicon-dark.png";

const CHANGELOG_ITEMS = [
  "统一输入框点按前后的文字排版，减少源码编辑时的多余留白。",
  "各栏目常驻导入、导出和新建，调整搜索框与大字布局。",
  "恢复经典按钮比例和间距，加深选中按钮底色。",
  "恢复经典排版，分类集中到菜单，支持系统大字体。",
  "源码工具栏新增撤销、重做和查找替换。",
  "支持自定义分类、分类筛选和搜索。",
  "自动保存编辑内容，减少本地重复存储。",
  "支持分享到其他应用或导出到系统文件夹。",
];

function makeExcerpt(content: string) {
  return content
    .replace(/[#>*`\-\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 84);
}

function formatTime(iso: string) {
  const date = new Date(iso);
  const now = new Date();
  const diffMinutes = Math.floor((now.getTime() - date.getTime()) / (60 * 1000));
  if (diffMinutes < 1) return "刚刚";
  if (diffMinutes < 60) return `${diffMinutes} 分钟前`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours} 小时前`;
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function normalizeImportedTitle(name: string) {
  return name.toLowerCase().endsWith(".md") ? name : `${name}.md`;
}

function stripExtension(name: string) {
  return name.replace(/\.[a-z0-9]+$/i, "");
}

function sanitizeFileName(name: string) {
  const trimmed = name.trim().replace(/[\\/:*?"<>|]/g, "-");
  return trimmed || "TinyMD 文档";
}

function normalizeTitleForCompare(value: string) {
  return stripExtension(value)
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[^\u4e00-\u9fa5a-z0-9]/gi, "");
}

function stripRedundantTitle(content: string, title: string) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const firstContentLine = lines.findIndex((line) => line.trim().length > 0);
  if (firstContentLine === -1) return content;
  const firstLine = lines[firstContentLine];
  const heading = firstLine.match(/^(#{1,6})\s+(.+)$/);
  if (!heading) return content;
  const headingText = normalizeTitleForCompare(heading[2]);
  const titleText = normalizeTitleForCompare(title);
  if (!headingText || headingText !== titleText) return content;
  lines.splice(firstContentLine, 1);
  while (lines[firstContentLine] !== undefined && !lines[firstContentLine].trim()) {
    lines.splice(firstContentLine, 1);
  }
  return lines.join("\n");
}

async function ensureExportsDir() {
  const info = await FileSystem.getInfoAsync(EXPORTS_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(EXPORTS_DIR, { intermediates: true });
  }
}

type PreparedExportArtifact = {
  safeBaseName: string;
  tempUri: string;
  mimeType: string;
  extension: "md" | "pdf";
};

export default function App() {
  const [ready, setReady] = useState(false);
  const [themeMode, setThemeMode] = useState<ThemeMode>("dark");
  const [recentViewMode, setRecentViewMode] = useState<RecentViewMode>("list");
  const [activeTab, setActiveTab] = useState<TabKey>("recent");
  const [editorMode, setEditorMode] = useState<EditorMode>("rendered");
  const [searchQuery, setSearchQuery] = useState("");
  const [documents, setDocuments] = useState<MarkdownDocument[]>(sampleDocuments);
  const [selectedId, setSelectedId] = useState(sampleDocuments[0]?.id ?? "");
  const [store] = useState(createWorkspaceStore);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saveStatus, setSaveStatus] = useState("保存中…");
  const [categories, setCategories] = useState<string[]>([]);
  const [filter, setFilter] = useState<string | null>(null);
  const [categoryMode, setCategoryMode] = useState<"filter" | "assign" | "create" | "rename" | null>(null);
  const [categoryName, setCategoryName] = useState("");
  const [editingCategory, setEditingCategory] = useState("");
  const history = useRef({ undo: [] as string[], redo: [] as string[], lastTyped: 0 });
  const editorInput = useRef<TextInput>(null);
  const [showTools, setShowTools] = useState(false);
  const [finding, setFinding] = useState(false);
  const [needle, setNeedle] = useState("");
  const [replacement, setReplacement] = useState("");
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [exportOpen, setExportOpen] = useState(false);
  const [exportName, setExportName] = useState(stripExtension(sampleDocuments[0]?.title ?? "TinyMD 文档"));
  const [exportFormat, setExportFormat] = useState<ExportFormat>("md");
  const [manageDocId, setManageDocId] = useState("");
  const [manageOpen, setManageOpen] = useState(false);
  const [manageDocTitle, setManageDocTitle] = useState("");
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const themeFade = useRef(new Animated.Value(1)).current;

  const deferredQuery = useDeferredValue(searchQuery);
  const palette = palettes[themeMode];
  const selectedDoc = documents.find((doc) => doc.id === selectedId) ?? documents[0];
  const draftContent = selectedDoc?.content ?? "";
  const readerContent = activeTab === "reader" && selectedDoc ? stripRedundantTitle(draftContent, selectedDoc.title) : "";
  const { width, fontScale } = useWindowDimensions();
  const stacked = (width - 32) / fontScale < 285;
  const topInset = (Platform.OS === "android" ? StatusBar.currentHeight ?? 0 : 0) + 6;
  const githubMarkUrl = themeMode === "dark" ? GITHUB_MARK_DARK_URL : GITHUB_MARK_LIGHT_URL;

  useEffect(() => {
    let mounted = true;

    async function load() {
      try {
        const persisted = await store.load();
        if (!mounted) return;
        if (!persisted) {
          setReady(true);
          return;
        }
        setCategories(persisted.categories);
        const initialDocs = persisted.documents.length ? persisted.documents : sampleDocuments;
        const selectedDocId = initialDocs.some((doc) => doc.id === persisted.selectedId)
          ? persisted.selectedId
          : initialDocs[0]?.id || "";
        setDocuments(initialDocs);
        setSelectedId(selectedDocId);
        setThemeMode(persisted.themeMode ?? "dark");
        setRecentViewMode(persisted.recentViewMode ?? "list");
        setReady(true);
      } catch (error) {
        console.error("Failed to load TinyMD state", error);
        if (mounted) setLoadFailed(true);
      }
    }

    load();
    return () => { mounted = false; };
  }, [attempt, store]);

  const workspace = useMemo(() => ({
    documents, categories, selectedId, themeMode, recentViewMode,
  }), [documents, categories, selectedId, themeMode, recentViewMode]);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveVersion = useRef(0);
  const submitted = useRef<typeof workspace | null>(null);

  async function persist(manual = false) {
    if (pending.current) clearTimeout(pending.current);
    pending.current = null;
    submitted.current = workspace;
    const version = ++saveVersion.current;
    setSaveStatus("保存中…");
    try {
      await store.save(workspace);
      if (version === saveVersion.current) {
        setSaveStatus("已保存");
        if (manual) setEditorMode("rendered");
      }
    } catch (error) {
      console.error("Failed to save workspace", error);
      if (version === saveVersion.current) setSaveStatus("保存失败 · 点击重试");
    }
  }

  useEffect(() => {
    if (!ready || submitted.current === workspace) return;
    ++saveVersion.current;
    setSaveStatus("保存中…");
    if (activeTab === "editor" && editorMode === "source") {
      pending.current = setTimeout(() => persist(), 650);
    } else {
      persist();
    }
    const sub = AppState.addEventListener("change", state => {
      if (state !== "active" && pending.current) persist();
    });
    return () => {
      if (pending.current) clearTimeout(pending.current);
      pending.current = null;
      sub.remove();
    };
  }, [workspace, ready, activeTab, editorMode]);

  function remember(stack: string[], text: string) {
    stack.push(text);
    let size = 0;
    for (let i = stack.length - 1; i >= 0; i--) {
      size += stack[i].length;
      if (i < stack.length - 30 || (size > 500000 && i < stack.length - 1)) {
        stack.splice(0, i + 1);
        break;
      }
    }
  }

  function stepHistory(direction: "undo" | "redo") {
    const previous = history.current[direction].pop();
    if (previous === undefined) return;
    remember(direction === "undo" ? history.current.redo : history.current.undo, draftContent);
    history.current.lastTyped = 0;
    const cursor = Math.min(selection.start, previous.length);
    setSelection({ start: cursor, end: cursor });
    updateContent(previous);
  }

  function setDraftContent(content: string, typing = false) {
    if (content === draftContent) return;
    const now = Date.now();
    if (!typing || now - history.current.lastTyped > 650) remember(history.current.undo, draftContent);
    history.current.lastTyped = typing ? now : 0;
    history.current.redo.length = 0;
    updateContent(content);
  }

  function findText(action: "next" | "replace" | "all") {
    if (!needle) return;
    const first = draftContent.indexOf(needle);
    if (first < 0) {
      Alert.alert("未找到匹配内容");
      return;
    }
    editorInput.current?.focus();
    if (action === "all") {
      setDraftContent(draftContent.split(needle).join(replacement));
      setSelection({ start: first, end: first + replacement.length });
      return;
    }
    const hasSelection = draftContent.slice(selection.start, selection.end) === needle;
    const next = draftContent.indexOf(needle, selection.end);
    const start = action === "replace" && hasSelection ? selection.start : next < 0 ? first : next;
    if (action === "replace") {
      setDraftContent(draftContent.slice(0, start) + replacement + draftContent.slice(start + needle.length));
    }
    setSelection({ start, end: start + (action === "replace" ? replacement.length : needle.length) });
  }

  function updateContent(content: string) {
    const updatedAt = new Date().toISOString();
    setDocuments(current => current.map(doc => doc.id === selectedId
      ? { ...doc, content, updatedAt, excerpt: makeExcerpt(content.slice(0, 512)) }
      : doc));
  }

  useEffect(() => {
    if (!selectedDoc) return;
    setExportName(stripExtension(selectedDoc.title));
  }, [selectedDoc?.id]);

  useEffect(() => {
    Animated.sequence([
      Animated.timing(themeFade, {
        toValue: 0.92,
        duration: 100,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(themeFade, {
        toValue: 1,
        duration: 180,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  }, [themeMode, themeFade]);

  const filteredDocs = useMemo(() => {
    if (activeTab !== "recent") return [];
    const query = deferredQuery.trim().toLowerCase();
    return documents.filter(doc =>
      (filter === null || (doc.category ?? "") === filter) &&
      (!query || doc.title.toLowerCase().includes(query) || doc.content.toLowerCase().includes(query))
    );
  }, [activeTab, deferredQuery, documents, filter]);

  function openDocument(doc: MarkdownDocument, nextTab: TabKey = "editor") {
    if (doc.id !== selectedId) {
      history.current = { undo: [], redo: [], lastTyped: 0 };
      setFinding(false);
      setShowTools(false);
    }
    setSelectedId(doc.id);
    setSelection({ start: 0, end: 0 });
    setExportOpen(false);
    startTransition(() => setActiveTab(nextTab));
  }

  function applyFormatting(kind: "h1" | "quote" | "ul" | "task" | "code" | "bold") {
    const start = selection.start;
    const end = selection.end;
    const selectedText = draftContent.slice(start, end);
    let nextText = draftContent;
    let nextSelection = selection;

    const insert = (value: string, cursorOffset?: number) => {
      nextText = `${draftContent.slice(0, start)}${value}${draftContent.slice(end)}`;
      const position = cursorOffset ?? value.length;
      nextSelection = {
        start: start + position,
        end: start + position,
      };
    };

    const wrapSelected = (prefix: string, suffix = "") => {
      const content = selectedText || "内容";
      const value = `${prefix}${content}${suffix}`;
      nextText = `${draftContent.slice(0, start)}${value}${draftContent.slice(end)}`;
      const innerStart = start + prefix.length;
      const innerEnd = innerStart + content.length;
      nextSelection = { start: innerStart, end: innerEnd };
    };

    const lineStart = draftContent.lastIndexOf("\n", start - 1) + 1;
    const lineEndCandidate = draftContent.indexOf("\n", end);
    const lineEnd = lineEndCandidate === -1 ? draftContent.length : lineEndCandidate;
    const currentLine = draftContent.slice(lineStart, lineEnd);

    const prefixLine = (prefix: string) => {
      const updatedLine = currentLine.startsWith(prefix) ? currentLine : `${prefix}${currentLine}`;
      nextText = `${draftContent.slice(0, lineStart)}${updatedLine}${draftContent.slice(lineEnd)}`;
      nextSelection = {
        start: lineStart + updatedLine.length,
        end: lineStart + updatedLine.length,
      };
    };

    switch (kind) {
      case "h1":
        prefixLine("# ");
        break;
      case "quote":
        prefixLine("> ");
        break;
      case "ul":
        prefixLine("- ");
        break;
      case "task":
        prefixLine("- [ ] ");
        break;
      case "code":
        if (selectedText) {
          wrapSelected("```txt\n", "\n```");
        } else {
          insert("```txt\n代码\n```", 7);
        }
        break;
      case "bold":
        wrapSelected("**", "**");
        break;
    }

    setDraftContent(nextText);
    setSelection(nextSelection);
  }

  function handleSelectionChange(
    event: NativeSyntheticEvent<TextInputSelectionChangeEventData>
  ) {
    setSelection(event.nativeEvent.selection);
  }

  async function importDocument() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ["text/markdown", "text/plain"],
        copyToCacheDirectory: true,
        multiple: false,
      });

      if (result.canceled || !result.assets.length) {
        return;
      }

      const asset = result.assets[0];
      const importedTitle = normalizeImportedTitle(asset.name || "imported.md");
      const content = await FileSystem.readAsStringAsync(asset.uri, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      if (asset.uri.startsWith(FileSystem.cacheDirectory + "DocumentPicker/")) {
        await FileSystem.deleteAsync(asset.uri, { idempotent: true })
          .catch(error => console.warn("Import cache cleanup failed", error));
      }

      const nextDoc: MarkdownDocument = {
        id: `doc-${Date.now()}`,
        title: importedTitle,
        content,
        excerpt: makeExcerpt(content),
        updatedAt: new Date().toISOString(),
        category: filter || undefined,
      };

      setDocuments((current) => [nextDoc, ...current]);
      openDocument(nextDoc);
    } catch (error) {
      console.error("Import failed", error);
      Alert.alert("导入失败", "没有成功读取这个 Markdown 文件。");
    }
  }

  async function prepareExportArtifact(): Promise<PreparedExportArtifact | null> {
    if (!selectedDoc) return null;
    const latestContent = selectedDoc.content;
    const safeBaseName = sanitizeFileName(exportName);
    await ensureExportsDir();

    if (exportFormat === "md") {
      const tempUri = `${EXPORTS_DIR}${safeBaseName}.md`;
      await FileSystem.writeAsStringAsync(tempUri, latestContent, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      return {
        safeBaseName,
        tempUri,
        mimeType: "text/markdown",
        extension: "md",
      };
    }

    const html = markdownToHtml(latestContent, {
      background: palette.background,
      text: palette.text,
      muted: palette.textSoft,
      border: palette.border,
      accent: palette.primary,
      panel: palette.panel,
      title: safeBaseName,
    });
    const printResult = await Print.printToFileAsync({ html });
    const tempUri = `${EXPORTS_DIR}${safeBaseName}.pdf`;
    await FileSystem.moveAsync({
      from: printResult.uri,
      to: tempUri,
    });
    return {
      safeBaseName,
      tempUri,
      mimeType: "application/pdf",
      extension: "pdf",
    };
  }

  async function shareExportDocument() {
    if (!selectedDoc) return;
    try {
      const artifact = await prepareExportArtifact();
      if (!artifact) return;

      const available = await Sharing.isAvailableAsync();
      if (!available) {
        Alert.alert("无法分享", "当前设备不支持系统分享，请使用导出到文件夹。");
        return;
      }

      await Sharing.shareAsync(artifact.tempUri, {
        mimeType: artifact.mimeType,
        dialogTitle: "导出 TinyMD 文档",
      });
      setExportOpen(false);
    } catch (error) {
      console.error("Share export failed", error);
      Alert.alert("导出失败", "没有成功生成分享文件。");
    }
  }

  async function exportDocumentToDirectory() {
    if (!selectedDoc) return;
    if (Platform.OS !== "android") {
      shareExportDocument();
      return;
    }

    try {
      const permissions =
        await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!permissions.granted || !permissions.directoryUri) return;

      const artifact = await prepareExportArtifact();
      if (!artifact) return;
      const destinationUri = await FileSystem.StorageAccessFramework.createFileAsync(
        permissions.directoryUri,
        `${artifact.safeBaseName}.${artifact.extension}`,
        artifact.mimeType
      );

      const encoding = artifact.extension === "md"
        ? FileSystem.EncodingType.UTF8 : FileSystem.EncodingType.Base64;
      const data = artifact.extension === "md"
        ? selectedDoc.content : await FileSystem.readAsStringAsync(artifact.tempUri, { encoding });
      await FileSystem.StorageAccessFramework.writeAsStringAsync(destinationUri, data, { encoding });
      await FileSystem.deleteAsync(artifact.tempUri, { idempotent: true })
        .catch(error => console.warn("Export cache cleanup failed", error));

      setExportOpen(false);
      Alert.alert("已导出", "文件已保存到你选择的系统目录。");
    } catch (error) {
      console.error("Directory export failed", error);
      Alert.alert(
        "导出失败",
        "没有成功写入所选目录。若存在同名文件，请尝试更换文件名后再导出。"
      );
    }
  }

  function createBlankDocument() {
    const baseTitle = `New Note ${documents.length + 1}.md`;
    const nextDoc: MarkdownDocument = {
      id: `doc-${Date.now()}`,
      title: baseTitle,
      category: filter || undefined,
      content: "# 新文档\n\n从这里开始写。",
      excerpt: "从这里开始写。",
      updatedAt: new Date().toISOString(),
    };
    setDocuments((current) => [nextDoc, ...current]);
    setEditorMode("source");
    setExportName(stripExtension(baseTitle));
    openDocument(nextDoc);
  }

  function promptManageDocument(doc: MarkdownDocument) {
    setManageDocId(doc.id);
    setManageDocTitle(doc.title);
    setManageOpen(true);
  }

  function deleteDocument(docId: string) {
    Alert.alert("删除文档", "确定删除「" + manageDocTitle + "」吗？", [
      { text: "取消", style: "cancel" },
      { text: "删除", style: "destructive", onPress: () => {
        const remaining = documents.filter(doc => doc.id !== docId);
        setDocuments(remaining.length ? remaining : sampleDocuments);
        setManageOpen(false);
        if (docId === selectedId) openDocument(remaining[0] ?? sampleDocuments[0], "recent");
      } },
    ]);
  }

  function renameDocument() {
    const title = normalizeImportedTitle(sanitizeFileName(renameValue));
    setDocuments(current => current.map(doc => doc.id === manageDocId
      ? { ...doc, title, updatedAt: new Date().toISOString() }
      : doc));
    if (selectedId === manageDocId) setExportName(stripExtension(title));
    setRenameOpen(false);
  }

  function assignCategory(category?: string) {
    setDocuments(current => current.map(doc => doc.id === manageDocId ? { ...doc, category } : doc));
    setCategoryMode(null);
  }

  function replaceCategory(name?: string) {
    setCategories(current => name
      ? current.map(item => item === editingCategory ? name : item)
      : current.filter(item => item !== editingCategory));
    setDocuments(current => current.map(doc =>
      doc.category === editingCategory ? { ...doc, category: name } : doc));
    if (filter === editingCategory) setFilter(name ?? null);
    setCategoryMode(null);
  }

  function submitCategory(value: string) {
    const name = value.trim();
    if (!name || ["全部", "全部分类", "未分类", ...categories.filter(item =>
      categoryMode !== "rename" || item !== editingCategory
    )].some(item => item.toLowerCase() === name.toLowerCase())) {
      Alert.alert("请输入有效且不重复的分类名");
      return;
    }
    if (categoryMode === "rename") {
      replaceCategory(name);
      return;
    }
    setCategories(current => [...current, name]);
    if (categoryMode === "assign") assignCategory(name);
    else setFilter(name);
    setCategoryMode(null);
  }

  const styles = useMemo(() => createStyles(palette, topInset, stacked), [palette, topInset, stacked]);

  if (!ready) {
    return (
      <SafeAreaView style={[styles.app, styles.centered]}>
        <StatusBar barStyle={themeMode === "dark" ? "light-content" : "dark-content"} />
        <Text style={styles.loadingTitle}>TinyMD</Text>
        <Text style={styles.loadingText}>{loadFailed ? "读取失败，原有数据已保留。" : "正在载入文档与主题设置…"}</Text>
        {loadFailed && <ActionButton label="重新读取" palette={palette} onPress={() => {
          setLoadFailed(false);
          setAttempt(value => value + 1);
        }} />}
      </SafeAreaView>
    );
  }

  return (
    <Animated.View style={[styles.app, { opacity: themeFade }]}>
      <StatusBar barStyle={themeMode === "dark" ? "light-content" : "dark-content"} />

      <View style={styles.header}>
        <Text style={styles.headerTitle}>Tiny<Text style={{ color: palette.primaryStrong }}>MD</Text></Text>
        <View style={styles.headerActions}>
          <Pressable accessibilityRole="button" style={styles.headerButton} onPress={importDocument}>
            <Text style={styles.headerButtonText}>导入</Text>
          </Pressable>
          <Pressable accessibilityRole="button" style={styles.headerButton}
            onPress={() => { Keyboard.dismiss(); setExportOpen(true); }}>
            <Text style={styles.headerButtonText}>导出</Text>
          </Pressable>
          <ActionButton label="新建" onPress={createBlankDocument} palette={palette} primary prominence="toolbar" />
        </View>
      </View>
      {saveStatus.startsWith("保存失败") && (
        <Text style={styles.actionSheetButtonDangerText} onPress={() => persist()}>{saveStatus}</Text>
      )}

      <View style={styles.tabRow}>
        {[
          ["recent", "最近"],
          ["editor", "编辑"],
          ["reader", "阅读"],
          ["settings", "设置"],
        ].map(([key, label]) => {
          const current = key as TabKey;
          const active = current === activeTab;
          return (
            <Pressable
              key={key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setActiveTab(current)}
              style={[styles.tabButton, active && styles.tabButtonActive]}
            >
              <Text style={[styles.tabButtonText, active && styles.tabButtonTextActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      {activeTab === "recent" ? (
        <ScrollView
          style={styles.screen}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.toolbarRow}>
            <View style={styles.searchBar}>
              <View style={styles.lens}><View style={styles.handle} /></View>
              <SingleLineField palette={palette} search value={searchQuery} onChangeText={setSearchQuery}
                placeholder={stacked ? "搜索文档" : "搜索标题或内容"} accessibilityLabel="搜索标题或内容" />
            </View>
            <View style={styles.modeSwitch}>
              {(["list", "preview"] as const).map(mode => {
                const active = recentViewMode === mode;
                const backgroundColor = active ? palette.primaryStrong : palette.textSoft;
                return (
                  <Pressable key={mode} accessibilityRole="button"
                    accessibilityLabel={mode === "list" ? "列表" : "窗口"}
                    accessibilityState={{ selected: active }}
                    style={[styles.modeButton, active && styles.modeActive]}
                    onPress={() => setRecentViewMode(mode)}>
                    <View style={styles.modeIcon}>
                      {Array.from({ length: mode === "list" ? 3 : 4 }, (_, i) => (
                        <View key={i} style={[mode === "list" ? styles.iconLine : styles.iconSquare, { backgroundColor }]} />
                      ))}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View style={styles.libraryActions}>
            <Pressable accessibilityRole="button" accessibilityHint="选择或管理分类"
              style={styles.filterButton} onPress={() => setCategoryMode("filter")}>
              <Text style={styles.filterLabel}>{filter === null ? "全部分类" : filter || "未分类"}</Text>
              <View style={styles.chevron} />
            </Pressable>
            <Text style={styles.docTime}>{filteredDocs.length} 篇</Text>
          </View>
          {!filteredDocs.length ? (
            <EmptyState title={deferredQuery.trim() ? "没有匹配的文档" : "这里还没有文档"}
              body={deferredQuery.trim() ? "试试其他关键词或分类" : "长按文档可更改分类，也可以直接新建或导入。"}
              palette={palette} />
          ) : (
            <View style={recentViewMode === "list" ? styles.listColumn : styles.previewGrid}>
              {filteredDocs.map(doc => {
                const list = recentViewMode === "list";
                const selected = selectedId === doc.id;
                const compact = list && !stacked;
                const title = stripExtension(doc.title) || doc.title;
                const summary = doc.excerpt.startsWith(title) ? doc.excerpt.slice(title.length).trim() : doc.excerpt;
                return (
                  <Pressable key={doc.id} accessibilityRole="button" accessibilityState={{ selected }} accessibilityHint="长按管理文档"
                    onPress={() => openDocument(doc)} onLongPress={() => promptManageDocument(doc)}
                    style={({ pressed }) => [
                      list ? styles.docRow : styles.previewCard,
                      pressed && { backgroundColor: palette.backgroundSoft },
                    ]}>
                    <View style={styles.docCopy}>
                      <View style={styles.titleLine}>
                        <Text style={[styles.docTitle, selected && styles.selectedTitle]} numberOfLines={stacked ? undefined : 2}>{title}</Text>
                        {compact && <Text style={styles.docTime}>{formatTime(doc.updatedAt)}</Text>}
                      </View>
                      {(!!summary || (compact && !!doc.category)) && (
                        <Text style={styles.docExcerpt} numberOfLines={list ? 2 : 4}>
                          {compact && !!doc.category && (
                            <Text style={styles.docCategory}>{doc.category}{summary ? "  ·  " : ""}</Text>
                          )}
                          {summary}
                        </Text>
                      )}
                      {!compact && (
                        <View style={styles.docMeta}>
                          {!!doc.category && <Text style={styles.docCategory}>{doc.category}</Text>}
                          <Text style={styles.docTime}>{formatTime(doc.updatedAt)}</Text>
                        </View>
                      )}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
        </ScrollView>
      ) : null}

      {activeTab === "editor" ? (
        <KeyboardAvoidingView
          style={styles.screen}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          keyboardVerticalOffset={Platform.OS === "ios" ? topInset + 18 : 0}
        >
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {selectedDoc ? (
              <>
                <View style={styles.docHeader}>
                  <View style={styles.docHeaderCopy}>
                    <Text style={styles.editorTitle}>{selectedDoc.title}</Text>
                    <Text style={styles.editorMeta}>
                      最后修改 {formatTime(selectedDoc.updatedAt)} · {saveStatus}
                    </Text>
                  </View>
                  <View style={styles.docHeaderActions}>
                    <MiniToggle
                      label="正文"
                      active={editorMode === "rendered"}
                      onPress={() => setEditorMode("rendered")}
                      palette={palette}
                    />
                    <MiniToggle
                      label="源码"
                      active={editorMode === "source"}
                      onPress={() => setEditorMode("source")}
                      palette={palette}
                    />
                    {editorMode === "source" && (
                      <MiniToggle label="工具" active={showTools} palette={palette} onPress={() => setShowTools(!showTools)} />
                    )}
                  </View>
                </View>

                {editorMode === "source" && showTools && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled" contentContainerStyle={styles.categoryRow}>

                    {(["undo", "redo"] as const).map(direction => (
                      <Pressable key={direction} disabled={!history.current[direction].length}
                        onPress={() => stepHistory(direction)}
                        style={[styles.formatButton, !history.current[direction].length && { opacity: 0.4 }]}>
                        <Text style={styles.formatButtonText}>{direction === "undo" ? "撤销" : "重做"}</Text>
                      </Pressable>
                    ))}
                    <MiniToggle label="查找" active={finding} palette={palette} onPress={() => setFinding(!finding)} />

                  {([
                    ["H1", "h1"],
                    ["引用", "quote"],
                    ["清单", "ul"],
                    ["任务", "task"],
                    ["代码", "code"],
                    ["加粗", "bold"],
                  ] as const).map(([label, kind]) => (
                    <Pressable
                      key={kind}
                      onPress={() => {
                        setEditorMode("source");
                        applyFormatting(kind);
                      }}
                      style={styles.formatButton}
                    >
                      <Text style={styles.formatButtonText}>{label}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
                )}
                {showTools && finding && editorMode === "source" && (
                  <View style={styles.formatRow}>
                    <SingleLineField palette={palette} style={stacked ? { width: "100%" } : { flex: 1 }} value={needle} onChangeText={setNeedle}
                      placeholder="查找内容" onSubmitEditing={() => findText("next")} />
                    <SingleLineField palette={palette} style={stacked ? { width: "100%" } : { flex: 1 }} value={replacement} onChangeText={setReplacement}
                      placeholder="替换为" />
                    <View style={[styles.formatRow, { width: "100%" }]}>
                      {([["next", "下一个"], ["replace", "替换"], ["all", "全部替换"]] as const).map(([action, label]) => (
                        <MiniToggle key={action} label={label} active={false} palette={palette} onPress={() => findText(action)} />
                      ))}
                    </View>
                  </View>
                )}

                <View style={styles.editorSurface}>
                  {editorMode === "rendered" ? (
                    <SimpleMarkdown
                      content={draftContent}
                      color={palette.text}
                      muted={palette.textSoft}
                      border={palette.border}
                      accent={palette.primary}
                      panel={palette.backgroundSoft}
                    />
                  ) : (
                    <View>
                      {!draftContent && (
                        <Text pointerEvents="none" accessible={false} importantForAccessibility="no"
                          style={styles.editorHint}>开始写 Markdown…</Text>
                      )}
                      <TextInput
                        ref={editorInput}
                        multiline
                        value={draftContent}
                        onChangeText={text => setDraftContent(text, true)}
                        onSelectionChange={handleSelectionChange}
                        selection={selection}
                        style={styles.editorInput}
                        accessibilityLabel="Markdown 源码"
                        underlineColorAndroid="transparent"
                        textAlignVertical="top"
                      />
                    </View>
                  )}
                </View>

                <View style={styles.footerActions}>
                  <ActionButton label="保存" onPress={() => persist(true)} palette={palette} primary />
                  <ActionButton label="导出" onPress={() => setExportOpen(true)} palette={palette} />
                </View>
              </>
            ) : (
              <EmptyState
                title="还没有打开文档"
                body="先导入一个 Markdown 文件，或者新建一个空白文档。"
                palette={palette}
              />
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      ) : null}

      {activeTab === "reader" ? (
        <ScrollView
          style={styles.screen}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {selectedDoc ? (
            <>
              <View style={styles.readerSurface}>
                <View style={styles.readerHeader}>
                  <Text style={styles.readerTitle}>{stripExtension(selectedDoc.title)}</Text>

                </View>
                <SimpleMarkdown
                  content={readerContent}
                  color={palette.text}
                  muted={palette.textSoft}
                  border={palette.border}
                  accent={palette.primary}
                  panel={palette.backgroundSoft}
                />
              </View>
            </>
          ) : (
            <EmptyState
              title="没有可阅读的文档"
              body="先在最近文件里选中一份文档。"
              palette={palette}
            />
          )}
        </ScrollView>
      ) : null}

      {activeTab === "settings" ? (
        <ScrollView
          style={styles.screen}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.settingsCard}>
            <Text style={styles.settingsTitle}>主题模式</Text>
            <View style={styles.themeGrid}>
              {([
                ["light", "浅色", "白天整理与快速浏览"],
                ["dark", "夜间", "深底浅字，适合长时间阅读"],
                ["sepia", "Sepia", "更接近纸感的暖色底"],
              ] as const).map(([mode, label, body]) => {
                const active = themeMode === mode;
                return (
                  <Pressable
                    key={mode}
                    onPress={() => setThemeMode(mode)}
                    style={[styles.themeCard, active && styles.themeCardActive]}
                  >
                    <Text style={[styles.themeCardTitle, active && styles.themeCardTitleActive]}>
                      {label}
                    </Text>
                    <Text style={[styles.themeCardText, active && styles.themeCardTextActive]}>{body}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View style={styles.settingsCard}>
            <Text style={styles.settingsTitle}>更新日志</Text>
            <Text style={styles.versionText}>TinyMD {APP_VERSION}</Text>
            <View style={styles.changelogList}>
              {CHANGELOG_ITEMS.map((item) => (
                <View key={item} style={styles.changelogItem}>
                  <Text style={styles.changelogBullet}>•</Text>
                  <Text style={styles.changelogText}>{item}</Text>
                </View>
              ))}
            </View>
          </View>
          <Pressable
            style={styles.projectFooter}
            onPress={() => Linking.openURL(PROJECT_URL).catch(() => undefined)}
          >
            <Image
              source={{ uri: githubMarkUrl }}
              style={styles.projectFooterIcon}
            />
            <Text style={styles.projectFooterText}>Made by TTZW1001</Text>
          </Pressable>
        </ScrollView>
      ) : null}
      <Modal transparent visible={exportOpen} animationType="fade" onRequestClose={() => setExportOpen(false)}>
        <InputDialog cardStyle={styles.exportCard}>
          <Text style={styles.exportTitle}>导出文件</Text>
          <Text style={styles.exportHint}>
            当前文档 · {selectedDoc?.title}
          </Text>
          <SingleLineField
            palette={palette}
            value={exportName}
            onChangeText={setExportName}
            placeholder="输入文件名"
          />
          <View style={styles.exportFormatRow}>
            <MiniToggle
              label="MD"
              active={exportFormat === "md"}
              onPress={() => setExportFormat("md")}
              palette={palette}
            />
            <MiniToggle
              label="PDF"
              active={exportFormat === "pdf"}
              onPress={() => setExportFormat("pdf")}
              palette={palette}
            />
          </View>
          <View style={styles.exportActions}>
            <ActionButton label="取消" onPress={() => setExportOpen(false)} palette={palette} />
            <ActionButton label="分享" onPress={shareExportDocument} palette={palette} />
            <ActionButton
              label="导出到文件夹"
              onPress={exportDocumentToDirectory}
              palette={palette}
              primary
            />
          </View>
        </InputDialog>
      </Modal>
      <Modal
        transparent
        visible={manageOpen}
        animationType="fade"
        onRequestClose={() => setManageOpen(false)}
      >
        <ScrollView contentContainerStyle={styles.modalScrim} keyboardShouldPersistTaps="handled">
          <View style={styles.actionSheetCard}>
            <Text style={styles.modalTitle}>{manageDocTitle}</Text>
            <Text style={styles.modalSubtitle}>选择操作</Text>
            <View style={styles.actionSheetActions}>
              <Pressable
                style={[styles.actionSheetButton, styles.actionSheetButtonPrimary]}
                onPress={() => {
                  setRenameValue(stripExtension(manageDocTitle));
                  setManageOpen(false);
                  setRenameOpen(true);
                }}
              >
                <Text style={styles.actionSheetButtonPrimaryText}>重命名</Text>
              </Pressable>
              <Pressable
                style={styles.actionSheetButton}
                onPress={() => {
                  setCategoryName("");
                  setManageOpen(false);
                  setCategoryMode("assign");
                }}
              >
                <Text style={styles.actionSheetButtonText}>移动到分类</Text>
              </Pressable>
              <Pressable
                style={styles.actionSheetButton}
                onPress={() => deleteDocument(manageDocId)}
              >
                <Text style={styles.actionSheetButtonDangerText}>删除</Text>
              </Pressable>
              <Pressable
                style={styles.actionSheetButton}
                onPress={() => setManageOpen(false)}
              >
                <Text style={styles.actionSheetButtonText}>取消</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </Modal>
      <Modal
        transparent
        visible={renameOpen}
        animationType="fade"
        onRequestClose={() => setRenameOpen(false)}
      >
        <InputDialog cardStyle={styles.modalCard}>
          <Text style={styles.modalTitle}>重命名文件</Text>
          <SingleLineField
            palette={palette}
            value={renameValue}
            onChangeText={setRenameValue}
            placeholder="输入新的文件名"
            autoFocus
          />
          <View style={styles.modalActions}>
            <ActionButton label="取消" onPress={() => setRenameOpen(false)} palette={palette} />
            <ActionButton label="保存" onPress={renameDocument} palette={palette} primary />
          </View>
        </InputDialog>
      </Modal>
      <Modal transparent visible={categoryMode === "filter"} animationType="fade" onRequestClose={() => setCategoryMode(null)}>
        <ScrollView contentContainerStyle={styles.modalScrim}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>选择分类</Text>
            <Text style={styles.modalSubtitle}>长按自建分类可改名或删除</Text>
            {[null, "", ...categories].map(category => (
              <Pressable key={category ?? "全部"} accessibilityRole="button"
                accessibilityState={{ selected: filter === category }}
                style={[styles.actionSheetButton, filter === category && styles.actionSheetButtonPrimary]}
                onPress={() => { setFilter(category); setCategoryMode(null); }}
                onLongPress={category ? () => {
                  setEditingCategory(category);
                  setCategoryName(category);
                  setCategoryMode("rename");
                } : undefined}>
                <Text style={filter === category ? styles.actionSheetButtonPrimaryText : styles.actionSheetButtonText}>
                  {category === null ? "全部分类" : category || "未分类"}
                </Text>
              </Pressable>
            ))}
            <View style={styles.modalActions}>
              <ActionButton label="取消" palette={palette} onPress={() => setCategoryMode(null)} />
              <ActionButton label="新建分类" primary palette={palette} onPress={() => {
                setCategoryName("");
                setCategoryMode("create");
              }} />
            </View>
          </View>
        </ScrollView>
      </Modal>
      <Modal transparent visible={categoryMode !== null && categoryMode !== "filter"} animationType="fade" onRequestClose={() => setCategoryMode(null)}>
        <InputDialog cardStyle={styles.modalCard}>
          <Text style={styles.modalTitle}>
            {categoryMode === "assign" ? "移动到分类" : categoryMode === "rename" ? "管理分类" : "新建分类"}
          </Text>
          {categoryMode === "assign" ? (

              <View style={styles.modalActions}>
                {["", ...categories].map(name => (
                  <MiniToggle key={name} label={name || "未分类"} palette={palette}
                    active={(documents.find(doc => doc.id === manageDocId)?.category ?? "") === name}
                    onPress={() => assignCategory(name || undefined)} />
                ))}
              </View>
          ) : <Text style={styles.modalSubtitle}>长按分类可重命名或删除，长按文档可更改分类。</Text>}
          <SingleLineField palette={palette} value={categoryName} onChangeText={setCategoryName}
            maxLength={24} placeholder="输入分类名"
            autoFocus={categoryMode !== "assign"} onSubmitEditing={event => submitCategory(event.nativeEvent.text)} />
          <View style={styles.modalActions}>
            {categoryMode === "rename" && (
              <ActionButton label="删除分类" palette={palette} onPress={() =>
                Alert.alert("删除分类", "此分类下的文档将保留在「未分类」中。", [
                  { text: "取消", style: "cancel" },
                  { text: "删除", style: "destructive", onPress: () => replaceCategory() },
                ])} />
            )}
            <ActionButton label="取消" palette={palette} onPress={() => setCategoryMode(null)} />
            <ActionButton label={categoryMode === "assign" ? "新建并移入" : "确定"} primary palette={palette} onPress={() => submitCategory(categoryName)} />
          </View>
        </InputDialog>
      </Modal>
    </Animated.View>
  );
}

function InputDialog({ children, cardStyle }: {
  children: React.ReactNode;
  cardStyle: React.ComponentProps<typeof View>["style"];
}) {
  const { height } = useWindowDimensions();
  const [cardHeight, setCardHeight] = useState(0);
  const [availableHeight, setAvailableHeight] = useState(height);
  // Keep the resting position until the keyboard actually overlaps the card.
  const paddingTop = Math.max(16, Math.min((height - cardHeight) / 2, availableHeight - cardHeight - 16));
  return (
    <KeyboardAvoidingView behavior="padding" style={localStyles.dialogBackdrop}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        onLayout={event => setAvailableHeight(event.nativeEvent.layout.height)}
        contentContainerStyle={[localStyles.dialogContent, cardHeight > 0 && { paddingTop, justifyContent: "flex-start" }]}
      >
        <View style={cardStyle} onLayout={event => setCardHeight(event.nativeEvent.layout.height)}>
          {children}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

type SingleLineProps = Pick<React.ComponentProps<typeof TextInput>,
  "onChangeText" | "autoFocus" | "maxLength" | "onSubmitEditing" | "accessibilityLabel"> & {
  value: string;
  placeholder: string;
  palette: Palette;
  search?: boolean;
  style?: React.ComponentProps<typeof View>["style"];
};

function SingleLineField({
  value, placeholder, palette, search, style, accessibilityLabel, ...input
}: SingleLineProps) {
  const fontSize = search ? 15 : 14;
  // Keep the hint in layout to reserve a full line even when empty.
  // Only the native input paints the value, so focus never switches text baselines.
  return (
    <View style={[
      localStyles.field,
      search ? { flex: 1, minHeight: 46 } : {
        borderWidth: 1, borderRadius: 2, borderColor: palette.border, backgroundColor: palette.background,
      },
      style,
    ]}>
      <TextInput
        {...input}
        value={value}
        accessibilityLabel={accessibilityLabel ?? placeholder}
        underlineColorAndroid="transparent"
        textAlignVertical="center"
        style={[localStyles.fieldInput, {
          fontSize, paddingHorizontal: search ? 0 : 12,
          color: palette.text,
        }]}
      />
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        style={[localStyles.fieldDisplay, { paddingHorizontal: search ? 0 : 12 }]}>
        <Text numberOfLines={1} style={{
          fontSize, includeFontPadding: true, color: palette.textSoft, opacity: value ? 0 : 1,
        }}>
          {placeholder}
        </Text>
      </View>
    </View>
  );
}

function ActionButton({
  label,
  onPress,
  palette,
  primary = false,
  prominence = "inline",
}: {
  label: string;
  onPress: () => void;
  palette: Palette;
  primary?: boolean;
  prominence?: "toolbar" | "inline";
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[
        prominence === "toolbar" ? localStyles.toolbarActionButton : localStyles.actionButton,
        {
          borderColor: primary ? palette.buttonFill : palette.border,
          backgroundColor: primary ? palette.buttonFill : prominence === "toolbar" ? palette.backgroundSoft : palette.panel,
        },
      ]}
    >
      <Text
        style={[
          localStyles.actionButtonText,
          prominence === "toolbar" && localStyles.toolbarActionText,
          { color: primary ? palette.primaryText : palette.text },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function MiniToggle({
  onLongPress,
  label,
  active,
  onPress,
  palette,
}: {
  label: string;
  active: boolean;
  onLongPress?: () => void;
  onPress: () => void;
  palette: Palette;
}) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      style={[
        localStyles.miniToggle,
        {
          borderColor: active ? palette.buttonFill : palette.border,
          backgroundColor: active ? palette.buttonFill : palette.panel,
        },
      ]}
    >
      <Text
        style={[
          localStyles.miniToggleText,
          { color: active ? palette.primaryText : palette.textMuted },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function EmptyState({
  title,
  body,
  palette,
}: {
  title: string;
  body: string;
  palette: Palette;
}) {
  return (
    <View style={[localStyles.emptyState, { borderColor: palette.border, backgroundColor: palette.panel }]}>
      <Text style={[localStyles.emptyStateTitle, { color: palette.text }]}>{title}</Text>
      <Text style={[localStyles.emptyStateBody, { color: palette.textSoft }]}>{body}</Text>
    </View>
  );
}

const localStyles = StyleSheet.create({
  dialogBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.18)" },
  dialogContent: { flexGrow: 1, justifyContent: "center", paddingVertical: 16, paddingHorizontal: 18 },
  field: { minHeight: 44 },
  fieldDisplay: { flexGrow: 1, paddingVertical: 9, justifyContent: "center" },
  fieldInput: {
    ...StyleSheet.absoluteFillObject, paddingVertical: 0,
    includeFontPadding: true, backgroundColor: "transparent",
  },
  actionButton: {
    minHeight: 40,
    minWidth: 72,
    paddingHorizontal: 14,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 2,
  },
  toolbarActionButton: {
    minHeight: 42,
    minWidth: 68,
    paddingHorizontal: 12,
    paddingVertical: 5,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 3,
  },
  toolbarActionText: {
    fontSize: 16,
  },
  actionButtonText: {
    fontSize: 13,
    fontWeight: "700",
  },
  miniToggle: {
    paddingVertical: 4,
    minHeight: 34,
    minWidth: 56,
    paddingHorizontal: 10,
    justifyContent: "center",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 2,
  },
  miniToggleText: {
    fontSize: 12,
    fontWeight: "700",
  },
  emptyState: {
    borderWidth: 1,
    borderRadius: 2,
    padding: 16,
    gap: 8,
  },
  emptyStateTitle: {
    fontSize: 20,
    fontWeight: "700",
  },
  emptyStateBody: {
    fontSize: 14,
    lineHeight: 22,
  },
});

function createStyles(palette: Palette, topInset: number, stacked: boolean) {
  return StyleSheet.create({
    app: {
      flex: 1,
      backgroundColor: palette.background,
      paddingHorizontal: 14,
      paddingTop: topInset,
    },
    centered: {
      justifyContent: "center",
      alignItems: "center",
    },
    loadingTitle: {
      color: palette.text,
      fontSize: 28,
      fontWeight: "700",
      marginBottom: 10,
    },
    loadingText: {
      color: palette.textSoft,
      fontSize: 14,
    },
    header: {
      flexDirection: "row", alignItems: "center", justifyContent: "space-between",
      flexWrap: "wrap", gap: 6, paddingVertical: 9,
    },
    headerTitle: { color: palette.text, fontSize: 23, fontWeight: "800", letterSpacing: -0.8 },
    headerActions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginLeft: "auto" },
    headerButton: { minHeight: 44, paddingHorizontal: 7, justifyContent: "center" },
    headerButtonText: { color: palette.primaryStrong, fontSize: 16, fontWeight: "600" },
    tabRow: {
      flexDirection: "row", borderBottomWidth: 1, borderColor: palette.border, marginBottom: 17,
    },
    tabButton: {
      flex: 1, minHeight: 44, paddingVertical: 8, justifyContent: "center", alignItems: "center",
      borderBottomWidth: 2, borderColor: "transparent", marginBottom: -1,
    },
    tabButtonActive: { borderColor: palette.primary },
    tabButtonText: { color: palette.textMuted, fontSize: 14 },
    tabButtonTextActive: { color: palette.primaryStrong, fontWeight: "700" },
    screen: { flex: 1 },
    scrollContent: { paddingBottom: 48, gap: 15 },
    toolbarRow: { flexDirection: "row", alignItems: "center", gap: 10 },
    searchBar: {
      flex: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 13, gap: 12,
      minHeight: 48, borderWidth: 1, borderColor: palette.border, borderRadius: 5, backgroundColor: palette.panel,
    },
    lens: {
      width: 14, height: 14, borderWidth: 1.6, borderColor: palette.textSoft, borderRadius: 7,
      marginBottom: 3,
    },
    handle: {
      width: 7, height: 1.6, position: "absolute", top: 12, left: 9,
      backgroundColor: palette.textSoft, transform: [{ rotate: "45deg" }],
    },
    modeSwitch: { flexDirection: "row", alignItems: "center" },
    modeButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 5 },
    modeActive: { backgroundColor: palette.backgroundSoft },
    modeIcon: { flexDirection: "row", flexWrap: "wrap", width: 19, height: 19, alignContent: "space-between", justifyContent: "space-between" },
    iconLine: { width: 19, height: 3, borderRadius: 1 },
    iconSquare: { width: 8, height: 8, borderRadius: 1 },
    libraryActions: {
      flexDirection: "row", alignItems: "center", justifyContent: "space-between",
      flexWrap: "wrap", columnGap: 18,
    },
    filterButton: {
      maxWidth: "100%", minHeight: 44, flexDirection: "row", gap: 10, alignItems: "center", paddingHorizontal: 4,
    },
    filterLabel: { color: palette.text, fontSize: 16, fontWeight: "700", flexShrink: 1 },
    chevron: {
      width: 9, height: 9, marginBottom: 5, borderBottomWidth: 1.5, borderRightWidth: 1.5,
      borderColor: palette.textMuted, transform: [{ rotate: "45deg" }],
    },
    listColumn: { backgroundColor: palette.panel, borderRadius: 6, overflow: "hidden" },
    docRow: {
      borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border,
      paddingHorizontal: 17, paddingVertical: 18,
    },
    selectedTitle: { color: palette.primaryStrong },
    docCopy: { flexGrow: 1, gap: 10 },
    titleLine: { flexDirection: "row", alignItems: "baseline", gap: 10 },
    docTitle: { flex: 1, color: palette.text, fontSize: 16, fontWeight: "700" },
    docExcerpt: { color: palette.textSoft, fontSize: 14, lineHeight: 22 },
    docMeta: { marginTop: "auto", flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 4 },
    docCategory: { color: palette.primaryStrong, fontSize: 13, fontWeight: "600" },
    docTime: { color: palette.textSoft, fontSize: 13 },
    previewGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 16 },
    previewCard: {
      width: stacked ? "100%" : "48%", minHeight: 132, backgroundColor: palette.panel,
      borderRadius: 7, paddingHorizontal: 14, paddingVertical: 17,
    },
    categoryRow: { gap: 8, alignItems: "center" },
    docHeader: { gap: 16 },
    docHeaderCopy: { gap: 8 },
    editorTitle: {
      color: palette.text,
      fontSize: 20,
      fontWeight: "800",
    },
    editorMeta: {
      color: palette.textSoft,
      fontSize: 14,
    },
    docHeaderActions: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      alignSelf: "flex-start",
    },
    editorSurface: {
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.editorSurface,
      borderRadius: 2,
      padding: 14,
      minHeight: 420,
    },
    editorHint: {
      position: "absolute", color: palette.textSoft, fontSize: 15, paddingVertical: 6, includeFontPadding: true,
    },
    editorInput: {
      minHeight: 420,
      color: palette.text,
      fontSize: 15,
      includeFontPadding: true,
      paddingHorizontal: 0,
      paddingVertical: 6,
      backgroundColor: "transparent",
    },
    footerActions: {
      flexDirection: "row",
      gap: 8,
      flexWrap: "wrap",
    },
    exportCard: {
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.panel,
      borderRadius: 2,
      padding: 14,
      gap: 12,
    },
    exportTitle: {
      color: palette.text,
      fontSize: 17,
      fontWeight: "800",
    },
    exportHint: {
      color: palette.textSoft,
      fontSize: 12,
      lineHeight: 18,
      marginTop: -2,
    },
    exportFormatRow: {
      flexDirection: "row",
      gap: 8,
    },
    exportActions: {
      flexDirection: "row",
      gap: 8,
      flexWrap: "wrap",
    },
    formatRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    formatButton: {
      paddingVertical: 4,
      minHeight: 34,
      paddingHorizontal: 10,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.panel,
      borderRadius: 2,
      justifyContent: "center",
      alignItems: "center",
    },
    formatButtonText: {
      color: palette.textMuted,
      fontSize: 12,
      fontWeight: "700",
    },
    readerSurface: {
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.panel,
      borderRadius: 2,
      padding: 16,
      gap: 14,
    },
    readerHeader: {
      gap: 4,
      paddingBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
    },
    readerTitle: {
      color: palette.text,
      fontSize: 24,
      lineHeight: 30,
      fontWeight: "800",
    },
    settingsCard: {
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.panel,
      borderRadius: 2,
      padding: 14,
      gap: 12,
    },
    settingsTitle: {
      color: palette.text,
      fontSize: 18,
      fontWeight: "800",
    },
    settingsBody: {
      color: palette.textMuted,
      fontSize: 14,
      lineHeight: 22,
    },
    themeGrid: {
      gap: 8,
    },
    themeCard: {
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.background,
      borderRadius: 2,
      padding: 12,
      gap: 6,
    },
    themeCardActive: {
      borderColor: palette.primary,
      backgroundColor: palette.backgroundSoft,
    },
    themeCardTitle: {
      color: palette.text,
      fontSize: 15,
      fontWeight: "700",
    },
    themeCardTitleActive: {
      color: palette.primaryStrong,
    },
    themeCardText: {
      color: palette.textSoft,
      fontSize: 13,
      lineHeight: 20,
    },
    themeCardTextActive: {
      color: palette.textMuted,
    },
    versionText: {
      color: palette.textSoft,
      fontSize: 12,
      marginTop: -4,
    },
    changelogList: {
      gap: 8,
    },
    changelogItem: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
    },
    changelogBullet: {
      color: palette.primary,
      fontSize: 14,
      lineHeight: 20,
    },
    changelogText: {
      flex: 1,
      color: palette.textMuted,
      fontSize: 13,
      lineHeight: 20,
    },
    projectFooter: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingTop: 2,
      paddingBottom: 6,
    },
    projectFooterIcon: {
      width: 18,
      height: 18,
      opacity: 0.9,
    },
    projectFooterText: {
      flexShrink: 1,
      color: palette.textMuted,
      fontSize: 13,
      lineHeight: 20,
    },
    modalScrim: {
      flexGrow: 1,
      paddingVertical: 24,
      backgroundColor: "rgba(0,0,0,0.18)",
      justifyContent: "center",
      paddingHorizontal: 18,
    },
    modalCard: {
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.panel,
      borderRadius: 3,
      padding: 16,
      gap: 12,
    },
    actionSheetCard: {
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.panel,
      borderRadius: 3,
      padding: 18,
      gap: 14,
    },
    modalTitle: {
      color: palette.text,
      fontSize: 18,
      fontWeight: "800",
    },
    modalSubtitle: {
      color: palette.textSoft,
      fontSize: 14,
    },
    modalActions: {
      flexDirection: "row",
      gap: 8,
      flexWrap: "wrap",
    },
    actionSheetActions: {
      gap: 10,
      marginTop: 6,
    },
    actionSheetButton: {
      minHeight: 48,
      borderWidth: 1,
      borderColor: palette.border,
      backgroundColor: palette.background,
      borderRadius: 3,
      justifyContent: "center",
      alignItems: "center",
    },
    actionSheetButtonPrimary: {
      borderColor: palette.primary,
      backgroundColor: palette.backgroundSoft,
    },
    actionSheetButtonText: {
      color: palette.text,
      fontSize: 15,
      fontWeight: "700",
    },
    actionSheetButtonPrimaryText: {
      color: palette.primaryStrong,
      fontSize: 15,
      fontWeight: "800",
    },
    actionSheetButtonDangerText: {
      color: palette.primary,
      fontSize: 15,
      fontWeight: "700",
    },
  });
}
