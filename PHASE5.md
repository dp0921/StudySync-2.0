# Phase 5 · Room permissions and figure discussions

Open **Doubts → Access** to manage the room. Member rows include a short room-specific suffix to distinguish matching nicknames. Role changes apply to the guest identity across connected tabs. Access controls work for offline members too. Membership alone does not grant a viewer write access.

| Action | Owner | Editor | Viewer |
|---|---|---|---|
| Read notes, canvas, ordinary chat and discussions | Yes | Yes | Yes |
| Export or practise privately | Yes | Yes | Yes |
| Write notes, edit shared objects, send chat and typing events | Yes | Yes | No |
| Ask, reply, resolve or reopen doubts | Yes | Yes | No |
| Undo eligible work of one's own | Yes | Yes | No |
| Clear the board or change roles | Yes | No | No |

Ownership is fixed to the existing creator ID. Editors may deliberately edit or delete shared objects individually. Owner-only Clear protects the global operation. It does not make editor content tamper-proof. Use viewer access for participants who should not change the workspace.

## Existing rooms and migration

1. Keep the existing database, session configuration and stable JWT secret. Deploy the new server and client together only after the release hold is cleared. Drain the old socket process and reconnect clients. A Phase 4 server has no knowledge of these restrictions and must not serve restricted rooms. Do not roll back to that server while restricted rooms remain active.
2. No data rewrite is required. Missing restricted, editors and doubts fields behave like false, an empty list and an empty list respectively. The user whose identity equals createdBy is the sole owner. Other existing members remain editors. In an unrestricted room a new code join is an editor, preserving open study sessions.
3. On the first role change, the server stores the current editor list with the owner's change applied and marks the room restricted. Subsequent new guests join as viewers. Promoting every viewer does not reopen the room. The owner can promote individual guests. This prevents bypassing a downgrade by choosing a new nickname. Anyone already admitted before restriction keeps their existing access unless explicitly changed.
4. Roles attach to guest identities, never display names. A fresh guest session is a new identity. There is no owner recovery, promotion to owner or transfer by nickname. Keep the original owner session while managing the room. Raw user IDs stay server-side for role updates. Requests use room-scoped author IDs.
5. Unattributed legacy strokes still render and can be deliberately edited by authorized members. Undo skips them. Existing unowned figure undo snapshots cannot be claimed. Their replacement on the next edit is automatic. Existing note versions, drafts, figures and chat remain readable. Room expiry is unchanged at 24 hours. No new archive, retention extension or export of discussions is introduced.

## Authorization and consistency

The supported topology is still one persistent Node backend. socketGuard.registerChange orders socket mutations by room and checks both socket membership and current active database membership and role before executing a change. The membership cache alone never grants write access. A role change is ordered with writes, broadcast to room sockets and acknowledged after persistence. Already accepted drawing packets may finish their normal durability flush. Later packets are checked with the new role. Reconnect reads the current policy. The REST join route only enrolls an identity and accepts no caller-selected role.

For multiple backend processes, replace the in-process ordering and broadcasts with shared coordination and database-conditional permission checks before scaling out. Each drawing packet now incurs an access lookup. Measure latency and throughput against the intended provider before release.

Board Undo finds the latest eligible group owned by the current author. Legacy, mixed-author, linked or peer-modified groups are skipped to protect other people's edits. If no group qualifies, Undo is a no-op. Figure undo uses the existing single most recent snapshot and requires the same actor, current graph revision and matching board version. Stale clients must refresh before retrying.

## Discussions and recovery

Create a figure, open Doubts, choose the figure and ask a question. Each thread follows its stable room-local figure ID across renames. The title button frames the figure. Resolve closes replies until reopened. Removing the figure or clearing the board leaves the conversation with a Figure removed label. Restoring the same ID reattaches it. An unrelated figure with the same name does not. Doubts are separate from Chat and have a room budget of 64 threads, 40 messages per thread including the initial question, 800 UTF-16 units per message and 256 KiB serialized total.

A viewer may pan, zoom, read chat and use Revise. If access changes mid-edit, an unconfirmed note stays in the local recovery flow. Export it before leaving, or ask the owner for editing access and review before retrying. Unsaved drawing packets remain in the in-memory outbox only. Do not close the tab with unsynced work. A read-only guest can leave after confirming the unsaved-work warning.
