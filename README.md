# Chess Multiplayer

Online chess for two players on separate devices (PC or phone), or one player against a bot.

Full chess rules are included: check/checkmate, stalemate, castling, en passant, promotion and the 50-move rule.

## Battle lobby

- Player 1 creates a lobby and shares the code or link. Player 2 joins with the code, or Player 1 adds a bot (Easy, Medium or Hard). The bot plays Black.
- Each player picks an army from a budget of 30 points, with at most 16 pieces (King included). Costs: Pawn 0.5, Knight 2, Bishop 2, Rook 2, Queen 4, Hopper 3, Chancellor 5, Ranger 4, Catapult 4, Gojo 5, Teleporter 4, DID 3, Demon 3, Hulk 4. The Queen is required, the King is free, there are at most 8 Pawns, and at most one Gojo. A normal army (8 pawns, 2 knights, 2 bishops, 2 rooks, queen) costs 20.
- The player who adds the bot also picks the bot's pieces.
- The army starts in a default layout. Drag a piece onto a square on your own two rows (dropping it on another piece swaps them). Drag a piece from your board onto the strip to remove it, or drag a card from the strip onto an empty square to add it. Pawns start on the second row; extra DIDs may start on the back rank.
- The Join screen lists lobbies waiting for player 2, updated live. You can also join with a code.
- When both players press **Ready**, **Start a game** becomes available.

## New pieces

- **Hopper (Ho):** steps 1 diagonally to an empty square; captures by jumping over exactly one piece diagonally.
- **Chancellor (Ch):** moves like a Rook and a Knight.
- **Ranger (Ra):** moves like a Knight, or 1 square orthogonally.
- **Catapult (Ca):** moves 1–2 squares orthogonally; can shoot an enemy exactly 2 squares away in a straight line without moving.
- **Gojo (Go):** moves 1 square in any direction, capturing enemies. After Gojo makes 2 normal moves, he can use **Hollow Purple** (toggle under the board). Hollow Purple plays a red + blue → purple animation, then fires from in front of Gojo along any queen line. Gojo stays where he is; every piece on the line up to the target square is destroyed, including your own. Only lines with at least one piece can be targeted. Tap a target to aim (the line is highlighted), tap again to fire. It cannot destroy a King. After firing, Gojo must make 2 more normal moves before firing again.
- **Teleporter (Te):** moves like a Bishop; once per game it can teleport to any empty square instead.
- **DID:** a small oil bottle that moves like a Pawn, does not promote, and has 3 HP. While a player has at least one DID on the board, all their Pawns gain **JUMP**. Select a Pawn, choose JUMP, then select a highlighted enemy Pawn. The Pawn leaps to the target, deals 1 damage, and returns to its square. Each Pawn waits two of its team's turns after its own JUMP; other Pawns recharge independently. Losing the last DID removes JUMP from all its Pawns immediately.
- **Demon:** moves like a Pawn without promotion. Select **Possess enemy** to take over an enemy non-King piece other than a Demon. Entering, switching and leaving each use a turn. A protected shadow reserves Demon's return square. The host retains its HP and active abilities, but moves like Demon (except a possessed Hulk, which keeps Hulk movement). A possessed DID does not grant its passive. If the host dies, Demon dies too.
- **Hulk:** costs 4 and starts as a Pawn-shaped piece that moves like a King. Each Hulk evolves after two allied deaths, then again after two more. In the final form it occupies a 2×2 area and slides along rows and files. Select **Hulk attack** to smash a nearby enemy or jump to a distant enemy along a row or file. A smash destroys its target and damages nearby side pieces by 2, pushing them up to two squares. A jump deals 2 damage and pushes its target one square; it is unavailable if the push or landing cannot be completed. After each Hulk action and on final evolution, surrounding non-Kings on either side are destroyed and Kings are pushed instead. A surviving jump target may therefore be destroyed by the automatic surrounding attack.
- When evolving, Hulk chooses a valid 2×2 footprint with the fewest pieces destroyed. If protected shadows or immovable Kings prevent expansion, it retries after later actions. A King that cannot be pushed stays in place. A pushed King's next turn has two actions, including a King move when possible; if no legal sequence can include one, the player receives a normal turn instead.

## HP and attacks

- Every piece displays its remaining HP (Pawns have 2; all other pieces, including DID, have 3). Ordinary chess captures still remove a piece immediately.
- JUMP and Catapult shots deal 1 damage; the target is removed at 0 HP. Catapult shots cannot target a King. Hollow Purple continues to destroy pieces instantly, except Kings. Kings are won by checkmate, not capture.


## Run locally

```
npm install
npm start
```

Open `http://localhost:3000`. Player one creates a lobby and shares the code or link; player two enters the code and joins.

## Put it online for free with Render

1. Put the contents of this folder in a GitHub repository.
2. In Render, choose **New → Blueprint**, connect that repository and select `render.yaml`.
3. Keep the service on the **Free** plan and deploy.
4. Open the Render URL and share it with the other player.

The server uses Render's assigned `PORT`. Free services sleep after inactivity and take about a minute to wake. Games are kept in memory and are lost when the service restarts or redeploys.
# chess-power
