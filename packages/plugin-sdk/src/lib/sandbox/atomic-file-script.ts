// Embedded only in platform-generated file helpers. Callers coordinate read/modify/write;
// atomic rename prevents readers from seeing truncated content and keeps failed writes intact.
// Never follow a final symlink or replace a file the executing identity cannot write.
export const ATOMIC_FILE_SCRIPT = String.raw`
const fileLimit = 32 * 1024 * 1024;
function readAtomicFile(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const info = fs.fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1) throw new Error('Unsupported file target');
    if (info.size > fileLimit) throw new Error('File exceeds the 32 MiB operation limit');
    return fs.readFileSync(fd);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}
function atomicWrite(filePath, content, createOnly = false) {
  if (Buffer.byteLength(content) > fileLimit) throw new Error('File exceeds the 32 MiB operation limit');
  const path = require('node:path');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  let existing;
  try { existing = fs.lstatSync(filePath); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (existing && (!existing.isFile() || existing.nlink !== 1)) throw new Error('Unsupported file target');
  if (existing && createOnly) throw new Error('Error: File already exists');
  if (existing) {
    const check = fs.openSync(filePath, fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    fs.closeSync(check);
  }
  const temporary = path.join(path.dirname(filePath), '.workspace-write-' + require('node:crypto').randomUUID() + '.tmp');
  let parent;
  try { parent = fs.openSync(path.dirname(filePath), fs.constants.O_RDONLY | fs.constants.O_DIRECTORY); }
  catch (error) { if (error.code !== 'EACCES') throw error; }
  let fd;
  try {
    fd = fs.openSync(temporary, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL, existing ? existing.mode & 0o777 : 0o644);
    if (existing) {
      const owner = fs.fstatSync(fd);
      if (owner.uid !== existing.uid || owner.gid !== existing.gid) fs.fchownSync(fd, existing.uid, existing.gid);
      fs.fchmodSync(fd, existing.mode & 0o777);
    }
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    if (createOnly) fs.linkSync(temporary, filePath);
    else fs.renameSync(temporary, filePath);
    if (parent !== undefined) fs.fsyncSync(parent);
  } finally {
    if (parent !== undefined) fs.closeSync(parent);
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
`
