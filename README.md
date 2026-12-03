# Chess Multiplayer

Online chess for two players on separate devices (PC or phone), with two extra pawns:

- **Scout (S)** – moves like a pawn, and can also step diagonally forward into an empty square.
- **Lancer (L)** – moves 1 or 2 squares straight forward from any rank; captures diagonally forward one square.

Full chess rules are included: check/checkmate, stalemate, castling, en passant, promotion and the 50-move rule.

## Run locally

```
npm install
npm start
```

Open `http://localhost:3000`. Player one creates a game and shares the code or link; player two enters the code and joins.

## Put it online for free with Render

1. Put the contents of this folder in a GitHub repository.
2. In Render, choose **New → Blueprint**, connect that repository and select `render.yaml`.
3. Keep the service on the **Free** plan and deploy.
4. Open the Render URL and share it with the other player.

The server uses Render's assigned `PORT`. Free services sleep after inactivity and take about a minute to wake. Games are kept in memory and are lost when the service restarts or redeploys.
# chess-power
