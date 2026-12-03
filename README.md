# Chess Multiplayer

Online chess for two players on separate devices (PC or phone), or one player against a bot.

Full chess rules are included: check/checkmate, stalemate, castling, en passant, promotion and the 50-move rule.

## Battle lobby

- Player 1 creates a lobby and shares the code or link. Player 2 joins with the code, or Player 1 adds a bot (Easy, Medium or Hard). The bot plays Black.
- Each player picks an army from a budget of 30 points, with at most 16 pieces (King included). Costs: Pawn 0.5, Knight 2, Bishop 2, Rook 2, Queen 4. The Queen is required, the King is free, and there are at most 8 pawns. A normal army (8 pawns, 2 knights, 2 bishops, 2 rooks, queen) costs 20.
- The army starts in a default layout. Tap a piece, then tap a square on your own two rows to move it. Pawns stay on the second row.
- When both players press **Ready**, **Start a game** becomes available.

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
