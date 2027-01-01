# MyMultiRAG — database

MongoDB 8 runs as the `rag-mongo` container. It is reachable only on the internal docker network
`rag_internal` and publishes no host port. The data directory is the bind mount **`./db/data`**
(git-ignored). The container runs as uid 1000, so these files belong to the host user and not to
root.

- **Root user:** created on the very first start from `MONGO_INITDB_ROOT_USERNAME` and
  `MONGO_INITDB_ROOT_PASSWORD` in `backend/.env`. Changing them later has no effect on an existing
  data dir (see *Changing the password*).
- **Database:** `rag`. The backend connects with `authSource=admin`.
- **Cache:** the WiredTiger cache is capped at 1 GB (`--wiredTigerCacheSizeGB 1`).
- **Other data on disk:** the original uploaded files are **not** in MongoDB. They are in
  `backend/data/uploads/<agentId>/<fileId><ext>`, and files attached to open chats in
  `backend/data/uploads/chat-<conversationId>/<attachmentId><ext>`. A complete backup needs both.

## Collections

| Collection | One document per | Main fields | Indexes |
|---|---|---|---|
| `agents` | agent | `ownerEmail`, `name`, `description`, `systemPrompt`, `files[]` (embedded: `originalName`, `ext`, `mimeType`, `size`, `source`, `status`, `error`, `segmentCount`, `charCount`, `extraction`, `uploadedAt`) | `{ownerEmail, name}` unique, `ownerEmail` |
| `filecontents` | ingested file | `agentId`, `fileId`, `segments[{index, label, text}]` (the extracted text) | `fileId` unique, `agentId` |
| `chunks` | text chunk | `agentId`, `fileId`, `fileName`, `segmentLabel`, `index`, `text`, `embedding` (384 floats), `embeddingModel` | `{agentId, fileId, index}`, `agentId`, `fileId` |
| `conversations` | conversation | `userEmail`, `agentId` (`null` = open chat), `agentName`, `model`, `reasoning`, `webSearch`, `title`, `lastMessageAt` | `{userEmail, lastMessageAt: -1}`, `userEmail`, `agentId` |
| `messages` | chat message | `conversationId`, `role`, `content`, `model`, `reasoning`, `sources[]` (`kind` `file` with `fileId`, or `web` with `url`), `attachments[{_id, name, mimeType, size}]`, `status` | `{conversationId, createdAt}`, `conversationId` |
| `attachments` | file attached to an open chat | `conversationId`, `userEmail`, `originalName`, `ext`, `mimeType`, `size`, `messageId` (`null` = not sent yet) | `conversationId` |
| `modelsnapshots` | one document, `_id: 'current'` | `providers[]` (the offered models), `fetchedAt`, `errors[]` | – |

All documents except `modelsnapshots` have `createdAt` and `updatedAt` (`attachments` only `createdAt`). Schemas and diagrams are in
[../backend/README.md](../backend/README.md#data-model). `filecontents` and `chunks` can always be
rebuilt from the uploads by re-indexing, and `modelsnapshots` is fetched again when missing. Agents, conversations, messages and attachments cannot.

## Shell access

The credentials are read from the container's own environment, so they never appear in your shell
history:

```bash
docker exec -it rag-mongo sh -c 'mongosh -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin rag'
```

Agents belong to one user (`ownerEmail`) and conversations to one user (`userEmail`); both hold the
lower-cased Google email. At startup the backend gives agents without an owner to
`LEGACY_AGENTS_OWNER` (`src/db/migrations.ts`).

Useful queries:

```js
db.agents.find({}, { ownerEmail: 1, name: 1, "files.originalName": 1, "files.status": 1 })
db.chunks.countDocuments({ agentId: ObjectId("…") })
db.conversations.find({ userEmail: "you@example.com" }).sort({ lastMessageAt: -1 }).limit(5)
```

## Backup (`mongodump`)

These commands produce a consistent, compressed archive of the `rag` database, streamed out of the
container:

```bash
docker exec rag-mongo sh -c 'mongodump --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db rag --archive --gzip' > rag-$(date +%F).archive.gz
# plus the original files and chat attachments:
tar czf rag-uploads-$(date +%F).tgz -C backend/data uploads
```

To make the archive smaller, add `--excludeCollection chunks --excludeCollection filecontents`. After
a restore, re-index every file (see the backend README).

## Restore (`mongorestore`)

```bash
# --drop replaces the existing collections of the rag database with the archive's content
docker exec -i rag-mongo sh -c 'mongorestore --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --nsInclude "rag.*" --drop --archive --gzip' < rag-2026-12-20.archive.gz
tar xzf rag-uploads-2026-12-20.tgz -C backend/data
docker-compose restart rag-backend      # reloads caches; resumes pending ingestion
```

## Where to look on disk

| Path | Content | Back up? |
|---|---|---|
| `db/data/` | MongoDB files | Use `mongodump`. Copying the folder works only while the container is stopped |
| `backend/data/uploads/` | Original documents (`<agentId>/`) and chat attachments (`chat-<conversationId>/`) | **Yes** |
| `backend/data/models/` | Embedding model download cache (about 130 MB) | No: re-downloaded automatically |

## Wipe

**Everything:** all agents, documents, conversations and the database user.

```bash
docker-compose down
rm -rf db/data/* backend/data/uploads/*
docker-compose up -d          # MongoDB re-initialises and creates the root user from backend/.env
```

**Only the chat history** (agents and documents stay):

```bash
docker exec rag-mongo sh -c 'mongosh --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin rag --eval "db.messages.deleteMany({}); db.conversations.deleteMany({}); db.attachments.deleteMany({})"'
rm -rf backend/data/uploads/chat-*
```

Delete a single agent with its files and conversations from the UI (*Agents → Delete*). That cascades
correctly; deleting documents by hand in the shell would leave files on disk.

## Changing the password

`MONGO_INITDB_ROOT_PASSWORD` only applies when the data directory is empty. To change it on an
existing install:

1. Update the user inside MongoDB (log in with the **old** password):

   ```bash
   docker exec -it rag-mongo mongosh -u rag -p --authenticationDatabase admin --eval 'db.getSiblingDB("admin").changeUserPassword("rag", passwordPrompt())'
   ```

2. Put the new password in `backend/.env`. If `MONGODB_URI` is set explicitly, update it there too.
3. Run `docker-compose up -d`.
