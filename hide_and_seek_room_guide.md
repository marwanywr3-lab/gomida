# Hide-and-seek bedroom: guide for the game builder

Load `hide_and_seek_room.glb`. It is a full-size bedroom with a small hall outside its door. Full data is in `hide_and_seek_room.json`.

- Units are meters, +Y is up, the floor is at y = 0, and the origin is the middle of the room floor.
- The room inside is about 3.89 × 3.80 m and 2.9 m high. The door is in the cut corner at -X, -Z, and the window is on the +X wall.
- 192,116 triangles, 179 plain-color PBR materials, no textures or UVs. Use triplanar mapping if you want textures.
- The file has no lights. Put one point light at each `light_*` node, plus soft ambient light. Screens, the lamp shade and PC fans have emissive colors.
- Everything loads closed. `start_value_in_photo` in the JSON is how each stood in the real room.

## Doors and drawers

Each one is a node with its origin on its hinge or slide and no rotation when closed. Its mesh is a child named `<node>_mesh`. To open it, either play the clip once (backwards to close), or set the value yourself: for `rotate`, `node.rotation` about the axis, in radians; for `slide`, `node.position = closed_position + axis × value`. Use one way or the other for each node.

| Node | Motion | Axis | Open value | Clip |
|---|---|---|---|---|
| `desk_drawer` | slide | (0.00, 0.00, 1.00) | 0.38 m | `desk_drawer_open` |
| `desk_door` | rotate | (0.00, 1.00, 0.00) | 1.5708 rad | `desk_door_open` |
| `pc_unit_high_drawer` | slide | (0.00, 0.00, 1.00) | 0.3 m | `pc_unit_high_drawer_open` |
| `pc_unit_low_drawer` | slide | (0.00, 0.00, 1.00) | 0.3 m | `pc_unit_low_drawer_open` |
| `door_leaf_1` | rotate | (0.00, 1.00, 0.00) | 1.18682 rad | `room_door_open` |
| `window_sash` | slide | (0.00, 0.00, -1.00) | 0.5 m | `window_sash_open` |
| `wardrobe_a_door_left` | rotate | (0.00, 1.00, 0.00) | -1.5708 rad | `wardrobe_a_door_left_open` |
| `wardrobe_b_door_left` | rotate | (0.00, 1.00, 0.00) | -1.5708 rad | `wardrobe_b_door_left_open` |
| `wardrobe_a_door_right` | rotate | (0.00, 1.00, 0.00) | 1.5708 rad | `wardrobe_a_door_right_open` |
| `wardrobe_b_door_right` | rotate | (0.00, 1.00, 0.00) | 1.5708 rad | `wardrobe_b_door_right_open` |
| `dresser_drawer_1` | slide | (1.00, 0.00, 0.00) | 0.34 m | `dresser_drawer_1_open` |
| `dresser_drawer_2` | slide | (1.00, 0.00, 0.00) | 0.34 m | `dresser_drawer_2_open` |
| `dresser_drawer_3` | slide | (1.00, 0.00, 0.00) | 0.34 m | `dresser_drawer_3_open` |
| `dresser_drawer_4` | slide | (1.00, 0.00, 0.00) | 0.34 m | `dresser_drawer_4_open` |
| `dresser_drawer_5` | slide | (1.00, 0.00, 0.00) | 0.34 m | `dresser_drawer_5_open` |
| `dresser_drawer_6` | slide | (1.00, 0.00, 0.00) | 0.34 m | `dresser_drawer_6_open` |
| `bed_a_curtain` | rotate | (0.00, 0.00, 1.00) | -1.22173 rad | `bed_a_curtain_open` |
| `bed_b_curtain` | rotate | (1.00, 0.00, 0.00) | 1.22173 rad | `bed_b_curtain_open` |
| `nightstand_drawer_low` | slide | (-1.00, 0.00, 0.00) | 0.24 m | `nightstand_drawer_low_open` |
| `nightstand_drawer_high` | slide | (-1.00, 0.00, 0.00) | 0.24 m | `nightstand_drawer_high_open` |
| `sofa_seat_lid` | rotate | (1.00, 0.00, 0.00) | 1.18682 rad | `sofa_seat_lid_open` |
| `chair_seat` | rotate | (0.00, 1.00, 0.00) | 1.5708 rad | `chair_seat_turn` |
| `hall_drawer_low` | slide | (0.71, 0.00, 0.71) | 0.3 m | `hall_drawer_low_open` |
| `hall_drawer_mid` | slide | (0.71, 0.00, 0.71) | 0.3 m | `hall_drawer_mid_open` |
| `hall_drawer_high` | slide | (0.71, 0.00, 0.71) | 0.3 m | `hall_drawer_high_open` |

The room door is a folding door of eight leaves. Play `room_door_open`, which moves them all. The chair seat turns freely between its `min_value` and `max_value`.

Opened together, `wardrobe_a_door_right` and `wardrobe_b_door_left` overlap open dresser drawers by about 1 cm, and `desk_door` overlaps the lifted `bed_a_curtain` by about 4 mm. Moved one at a time, nothing touches.

## Hiding places

Each `hide_*` node is an empty at the middle of a clear box. Sizes are width (x) × height (y) × depth (z) in the node's own axes. Those in drawers move with the drawer.

| Node | Position | Clear size | For | Open first |
|---|---|---|---|---|
| `hide_wardrobe_a` | (-1.69, 0.93, 1.01) | 0.45 × 1.68 × 0.45 | adult | `wardrobe_a_door_left`, `wardrobe_a_door_right` |
| `hide_under_bed_a` | (1.42, 0.19, -0.78) | 0.91 × 0.35 × 1.71 | adult | `bed_a_curtain` |
| `hide_under_bed_b` | (0.93, 0.19, 1.38) | 1.91 × 0.35 × 0.91 | adult | `bed_b_curtain` |
| `hide_sofa_storage` | (-0.52, 0.21, 1.07) | 0.70 × 0.31 × 1.11 | adult | `sofa_seat_lid` |
| `hide_under_desk` | (-0.01, 0.34, -1.57) | 0.93 × 0.65 × 0.63 | adult | - |
| `hide_hall_left_of_door` | (-2.16, 1.00, -1.30) | 0.23 × 1.98 × 0.29 | adult | `door_leaf_1` |
| `hide_hall_right_of_door` | (-1.35, 1.00, -2.11) | 0.23 × 1.98 × 0.29 | adult | `door_leaf_1` |
| `hide_wardrobe_b_tall` | (-1.69, 0.94, -0.67) | 0.35 × 1.69 × 0.33 | child | `wardrobe_b_door_right` |
| `hide_wardrobe_b_shelves` | (-1.69, 0.28, -0.29) | 0.35 × 0.35 × 0.33 | small | `wardrobe_b_door_left` |
| `hide_desk_cabinet` | (0.67, 0.29, -1.57) | 0.33 × 0.43 × 0.60 | small | `desk_door` |
| `hide_laundry_hamper` | (-1.13, 0.38, -1.41) | 0.21 × 0.38 × 0.21 | small | - |
| `hide_duvet_b_hollow` | (1.01, 0.69, 1.29) | 0.19 × 0.17 × 0.40 | small | - |
| `hide_corner_behind_robe` | (-1.55, 0.70, 1.72) | 0.44 × 1.22 × 0.35 | small | - |
| `hide_behind_duffel_bag` | (1.23, 0.15, 0.67) | 0.53 × 0.28 × 0.27 | small | - |
| `hide_desk_drawer` | (0.67, 0.61, -1.56) | 0.31 × 0.08 × 0.48 | small | `desk_drawer` |
| `hide_dresser_drawer_1` | (-1.69, 0.17, 0.33) | 0.41 × 0.11 × 0.71 | small | `dresser_drawer_1` |
| `hide_dresser_drawer_2` | (-1.69, 0.35, 0.33) | 0.41 × 0.11 × 0.71 | small | `dresser_drawer_2` |
| `hide_dresser_drawer_3` | (-1.69, 0.55, 0.33) | 0.41 × 0.11 × 0.71 | small | `dresser_drawer_3` |
| `hide_dresser_drawer_4` | (-1.69, 0.73, 0.33) | 0.41 × 0.11 × 0.71 | small | `dresser_drawer_4` |
| `hide_dresser_drawer_5` | (-1.69, 0.93, 0.33) | 0.41 × 0.11 × 0.71 | small | `dresser_drawer_5` |
| `hide_dresser_drawer_6` | (-1.69, 1.11, 0.33) | 0.41 × 0.11 × 0.71 | small | `dresser_drawer_6` |
| `hide_pc_unit_low_drawer` | (-0.74, 0.18, -1.66) | 0.31 × 0.15 × 0.39 | small | `pc_unit_low_drawer` |
| `hide_pc_unit_high_drawer` | (-0.74, 0.42, -1.66) | 0.31 × 0.15 × 0.39 | small | `pc_unit_high_drawer` |
| `hide_nightstand_drawer_low` | (1.75, 0.18, 0.47) | 0.29 × 0.16 × 0.35 | small | `nightstand_drawer_low` |
| `hide_nightstand_drawer_high` | (1.75, 0.42, 0.47) | 0.29 × 0.16 × 0.35 | small | `nightstand_drawer_high` |
| `hide_hall_drawer_low` | (-2.49, 0.21, -2.44) | 0.71 × 0.22 × 0.31 | small | `hall_drawer_low` |
| `hide_hall_drawer_mid` | (-2.49, 0.50, -2.44) | 0.71 × 0.22 × 0.31 | small | `hall_drawer_mid` |
| `hide_hall_drawer_high` | (-2.49, 0.79, -2.44) | 0.71 × 0.22 × 0.31 | small | `hall_drawer_high` |

`adult` means a full-size person fits, though some are tight and need a crouching or lying pose. `child` and `small` need a smaller character. One about 0.25 m tall and 0.07 m thick fits every place if it can lie down in the drawers.

## Spawn points

- `spawn_player_1` at (-0.78, 0.01, -0.10): hiders, middle of the room, looking at the window wall. It faces its own -Z.
- `spawn_player_2` at (0.47, 0.01, 0.45): hiders, by the two beds. It faces its own -Z.
- `spawn_seeker_hall` at (-1.89, 0.01, -1.84): the seeker counts here, in the hall, looking at the room door. It faces its own -Z.

## Suggested colliders

`collider` and `body` in the JSON suggest one for each node. Use `trimesh` for hollow furniture and drawers, or players can't get inside. Use `box` for solid props, and `none` for flat, hanging or tiny things. Doors and drawers should be kinematic bodies.

## Prompt you can paste

> Build a first-person hide-and-seek game in this room. Load the .glb at its real scale and keep its node names. Pressing E near a node whose extras have `interactive: true` plays its `clip`, and pressing it again plays it backwards. Hiders start at `spawn_player_*`, and the seeker counts to 20 at `spawn_seeker_hall`. A hider can hide at a `hide_*` node once the nodes in its `open_first` are open, and closing them again hides the player. Make the character small enough for the place, using `clear_size`.
