const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("node:fs");
const {test} = require("node:test");
const original = "file:///app/documents/note-legacy.md";
function setup() {
  let raw = JSON.stringify({documents: [{id:"1", title:"中文.md", content:"旧版正文", storageUri:original}, {id:"2",title:"empty",content:""}], selectedId:"1"});
  const files = new Map([[original, "outdated"]]);
  let writes = 0;
  const storage = {
    getItem: async () => raw,
    setItem: async (_, value) => { raw = value; },
  };
  const disk = {
    documentDirectory: "file:///app/",
    getInfoAsync: async uri => ({exists:files.has(uri)}),
    makeDirectoryAsync: async () => {},
    readAsStringAsync: async uri => {if(!files.has(uri)) throw Error("missing"); return files.get(uri)},
    writeAsStringAsync: async (uri,text) => { writes++; files.set(uri,text) },
    deleteAsync: async uri => files.delete(uri),
  };
  const code = ts.transpileModule(fs.readFileSync(require.resolve("../src/workspace.ts"),"utf8"), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText;
  const mod = {};
  new Function("require", "exports",code)(name => name === "expo-file-system/legacy" ? disk : {default:storage},mod);
  return {make:mod.createWorkspaceStore,files,disk,storage,raw:()=>raw,writes:()=>writes};
}
test("1.1 migration, empty note, category changes and deletion",async()=>{
  const db=setup(), store=db.make(), state=await store.load();
  await store.save(state);
  assert.equal(db.files.size,2);
  assert(!db.files.has(original));
  assert(!db.raw().includes("旧版正文"));
  assert.deepEqual(await db.make().load(),state);
  state.categories=["工作"];
  state.documents[0].category="工作";
  await store.save(state);
  assert.deepEqual(await db.make().load(),state);
  assert.equal(db.writes(),2);
  state.documents.pop();
  await store.save(state);
  assert.equal(db.files.size,1);
});
test("old index survives file and metadata failures, later saves still run in order", async()=>{
  const db=setup(), store=db.make(), state=await store.load();
  const old=db.raw(), write=db.disk.writeAsStringAsync, publish=db.storage.setItem;
  db.disk.writeAsStringAsync=async()=>{throw Error("disk full")};
  await assert.rejects(store.save(state),/disk full/);
  db.disk.writeAsStringAsync=write;
  db.storage.setItem=async()=>{throw Error("index")};
  await assert.rejects(store.save(state),/index/);
  assert.equal(db.raw(),old);
  assert.deepEqual([...db.files.keys()],[original]);
  db.storage.setItem=publish;
  const edit=content=>({...state,documents:[{...state.documents[0],content}]});
  await Promise.all(["a","b","c"].map(text=>store.save(edit(text))));
  assert.deepEqual(await db.make().load(),edit("c"));
  assert.equal(db.files.size,1);
  const index=db.raw();
  db.files.clear();
  await assert.rejects(db.make().load(),/missing/);
  assert.equal(db.raw(),index);
});

test("rejects a document path outside the workspace before reading it", async () => {
  const db = setup();
  const raw = JSON.stringify({
    documents: [{ id: "1", title: "bad.md", storageUri: "file:///app/documents/../note-1-1.md" }],
  });
  await db.storage.setItem("tinymd-state-v1", raw);
  await assert.rejects(db.make().load(), /Invalid document path/);
  assert.equal(db.raw(), raw);
});
