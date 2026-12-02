# T5 · Cassandra: de la Tierra al disco

A static web page (HTML + CSS + JS, no backend, no build, no CDN). It explores a Cassandra
cluster through semantic zoom, from the whole Earth down to a single node:

**Tierra → datacenter → rack → nodo por dentro**

- **Tierra:** a dotted globe showing the datacenters and the replication between them.
- **Datacenter:** the racks, with the nodes drawn as a graph of peers.
- **Rack:** the nodes turn into cards showing the RAM half and the Disco half. The memtable is in
  RAM; the commit log and the SSTable are on disk; a flush arrow goes from the memtable to the SSTable.

Content comes from T5.4 theory (§3, §5, §7, §8 Datacenters y racks, §10 El nodo por dentro) and
T5.5 (RF vs nivel de consistencia, coordinador).
The cluster (3 DCs × 3 racks × 2 nodes) is an **illustrative example**.

## Using it
- **Scroll wheel:** zooms through the levels continuously and snaps to the nearest one when you stop.
  One scroll gesture moves at most one level.
- **Click** a DC or rack to go in; **Esc**, the breadcrumbs, or the ‹ › buttons (browser history)
  go back and forward.
- **Hover** shows a card for whatever is under the pointer: a DC (the whole cluster lights up,
  with "Clúster" under the globe), a rack, a node, or a component inside a node card.
- **Panel links:** hover `'dc1': 3` in the keyspace to turn the globe to that DC; hover the
  write-path chips (Commit log, Memtable, flush, SSTable) to highlight them in every node.

### Replicas (top bar: **Réplicas**, **RF ▾**)
- **Réplicas** shows where the copies of one partition (`'u42'`, then `'u7'`, ...) live, at every level:
  - Tierra: the DCs that hold copies (×n) light up.
  - DC: the replica nodes, one per rack, linked.
  - Rack: one node card holds the row in its own SSTable; its neighbour does not.
- There are matching buttons inside the scene: next to the DC name, and inside the selected rack.
- **RF ▾** edits the keyspace RF per DC (0–3, at most one copy per rack). The globe, the markers
  and the `CREATE KEYSPACE` block update with it.
- Cassandra replicates **per partition**. "Replica set" is MongoDB's term, so the UI does not use it.

### Seguir una lectura (top bar)
Pick a consistency level: **ONE**, **LOCAL_QUORUM**, **QUORUM** or **ALL**. A guided tour follows
one read of `'u42'`:
1. A client on a random spot of land sends the query to the nearest DC that holds replicas.
2. The request enters the DC and lands on a node, the **[ coordinador ]**. It need not be a replica.
3. The coordinator asks as many replicas as the CL needs: first in its own DC. If that is not
   enough (QUORUM, ALL), the camera pulls back. Each other DC appears as its own frame
   ("OTRO DATACENTER") below this one. The request leaves through a door in the frame's
   bottom edge, along the inter-DC link.
4. Zoom into one replica:
   - the memtable misses (red shake);
   - two SSTables hold versions of the row;
   - the newest one wins;
   - the commit log is not read, because it is only for recovery.
5. Replies come back to the coordinator, then the result returns to the client on the globe.

The panel stays short:
- the CL selector at the top, which restarts the tour with that level;
- the chain of steps;
- the controls: run it on **Automático**, or step through it with **Siguiente**. Esc or **Salir** ends it.

Each step's explanation (formulas, counts, notes, the CQL) sits behind its caret ⌄. An open
caret follows the current step as the tour moves on.

### Seguir una escritura (top bar, next to "lectura")
Same layout as the read tour, but it follows a write of `'u42'`:
1. The client sends the write, and a node coordinates it, as in the read tour.
2. The write goes to **all** the replicas: the 9, in every DC, whatever the CL (T5.5.3). The CL
   only sets how many **ACKs** the coordinator waits for before answering the client. With
   ONE or LOCAL_QUORUM the other DCs still receive the write.
3. Zoom into one replica (T5.4.10):
   - the write is appended to the **commit log** (disk, sequential);
   - then it goes into the **memtable** (RAM);
   - then the replica sends its **ACK**, without touching any SSTable;
   - the flush arrow flashes: **later**, a flush writes the memtable as a *new* immutable SSTable.
4. ACKs come back. When the CL's count is reached, the coordinator answers the client, while the
   remaining ACKs keep arriving (e.g. QUORUM: confirms at 5, the counter goes on to 9/9).

Both tours have a step 4, **Busca las réplicas en el anillo**: the token ring opens beside the
card, and the coordinator finds the replicas (below). The scene only marks the replicas after that step.
It shows only the rings of the DCs the operation touches: a read with ONE or LOCAL_QUORUM shows the
local DC; QUORUM and ALL add the DCs they ask; a write always shows every DC with replicas.

### Anillo de tokens (top bar, right)
A centred overlay that blurs the page. It answers "which nodes hold this partition?" (T5.4.2–T5.4.4, T5.4.7):
- **One ring per datacenter**, all at the same angles. There is a single token space; each ring shows
  only one DC's vnodes, because `NetworkTopologyStrategy` picks each DC's replicas among its own nodes.
  The **Datacenters** toggles (left) choose which rings show; one ring on its own is drawn wider.
- **Colour = node** (six hues; Nodo 1 has the same colour in every DC). Every range also shows its
  node number. Each dot is a vnode token, and a range belongs to the vnode at its clockwise end.
  4 vnodes per node (an illustrative layout).
- **Node key** (left): hover a node, or any of its ranges, to light up all its vnode ranges and list
  its 4 tokens.
- **The seam** at the top is where 2⁶³−1 wraps round to −2⁶³.
- **Hover** a range, a dot, the centre, the seam or a DC label to see its theory.
- **Buscar** (`'u42'`, `'u7'`, ... or a typed key) plays the lookup as the four steps of T5.4.4:
  1. Murmur3 turns the key into a token. The three rows of `'u42'` give one token: it places partitions, not rows.
  2. The token is drawn as a line through every ring.
  3. The walk goes clockwise to the owning vnode.
  4. It continues until it has RF nodes on distinct racks. A node already chosen, or one whose rack
     already has a copy, is skipped (✕).

  The lookup lights only the ranges it lands on, not the node's other vnodes.

The token is the **real Murmur3** value (MurmurHash3 x64_128, seed 0, first 64 bits; checked against
the reference test vector). `token('u42')` = 2 128 039 481 040 906 518, the value `SELECT token(user_id)`
should show. The **vnode tokens are illustrative**, so the chosen nodes are only valid for this example cluster.

## Running it
Live: **https://joejbaldwin.github.io/t5-cassandra-topologia/**

Locally, from this folder: `python -m http.server 8767` → http://localhost:8767
(any static file server works; there is no build step).

Routes: `#/`, `#/dc1`, `#/dc1/rack2`. Esc goes up one level.

## Structure
- `js/data.js`: the topology (DCs, racks, nodes, keyspace) and the info cards (one default card
  per level plus one hover card per DC, rack, node and component). It also holds the replica
  token ring (`T5.murmur3`, `T5.token`, `T5.RING`, `T5.ringWalk` → `T5.replicas`) and the read/write
  plans per CL (`T5.need`, `T5.readPlan`, `T5.writePlan`).
  **To change the cluster, edit only this file.**
- `js/land.js`: continent outlines, copied from `NOTES/nosql-lab/topology.js`.
- `js/globe.js`: the dotted orthographic globe (canvas). The DC markers are HTML buttons.
- `js/scene.js`: the SVG for one DC. Each node is a single `<rect>` that morphs from a circle into
  a card.
- `js/tween.js`: animations, plus the "smooth zoom" (van Wijk) camera path.
- `js/ring.js`: the token-ring overlay (explore mode, plus the tour API: `hash → line → walk`).
- `js/read.js`: the "Seguir una lectura / escritura" walkthroughs (steps, camera moves, panel card). It drives
  the app through a small API passed in by `app.js`.
- `js/app.js`: a continuous depth value (0 Tierra · 1 DC · 2 rack) drives every transition; also
  the router, the wheel, the history buttons, the hover inspector, the Réplicas mode and the
  top-bar pop-overs.
- `css/style.css`: the T6 site's dark palette.
  - amber = memtable;
  - teal = commit log;
  - violet = SSTable.

## Next (planned)
- Compaction and tombstones.
- Gossip between nodes.
- Read repair and hinted handoff (T5.5.9), e.g. with a replica down.
