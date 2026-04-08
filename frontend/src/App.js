import React, { useEffect, useState } from "react";
import { Client } from "@heroiclabs/nakama-js";
import "./App.css";

const SERVER_KEY = "defaultkey";
const HOST = "127.0.0.1";
const PORT = "7350";
const USE_SSL = false;

function App() {
  const [client, setClient] = useState(null);
  const [session, setSession] = useState(null);
  const [socket, setSocket] = useState(null);
  const [match, setMatch] = useState(null);

  const [board, setBoard] = useState([
    ["", "", ""],
    ["", "", ""],
    ["", "", ""],
  ]);

  const [turn, setTurn] = useState("X");
  const [winner, setWinner] = useState("");
  const [status, setStatus] = useState("Connecting...");
  const [username, setUsername] = useState("");
  const [symbol, setSymbol] = useState("");
  const [matchIdInput, setMatchIdInput] = useState("");
  const [openMatches, setOpenMatches] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [players, setPlayers] = useState([]);
  const [timedMode, setTimedMode] = useState(false);

  useEffect(() => {
    connect();
  }, []);

  async function connect() {
    try {
      setStatus("Connecting to Nakama...");

      const c = new Client(SERVER_KEY, HOST, PORT, USE_SSL);

      const deviceId =
        localStorage.getItem("nakama-device-id") ||
        `device-${Math.random().toString(36).substring(2, 15)}`;

      localStorage.setItem("nakama-device-id", deviceId);

      const sess = await c.authenticateDevice(deviceId, true);
      const s = c.createSocket(USE_SSL, false);

      await s.connect(sess, true);

      setClient(c);
      setSession(sess);
      setSocket(s);
      setUsername(sess.username);

      setStatus("Connected. Choose an option.");

      s.onmatchdata = (result) => {
        try {
          const state = JSON.parse(new TextDecoder().decode(result.data));
          console.log("📥 Match state:", state);

          if (state.board) setBoard(state.board);
          if (state.turn) setTurn(state.turn);
          if (state.players) setPlayers(state.players);
          if (state.winner !== undefined) setWinner(state.winner || "");

          const myPlayer = state.players?.find(
            (p) => p.user_id === sess.user_id,
          );
          if (myPlayer) setSymbol(myPlayer.symbol || "");

          if (state.status === "waiting") {
            setStatus("Waiting for second player...");
          } else if (state.status === "playing") {
            setStatus(`Game in progress - Turn: ${state.turn}`);
          } else if (state.status === "finished") {
            if (state.winner === "draw") {
              setStatus("Game finished: Draw");
            } else {
              setStatus(`Game finished: ${state.winner} wins`);
            }
          }
        } catch (err) {
          console.error("❌ Failed to parse match state:", err);
        }
      };

      s.onmatchpresence = (presenceEvent) => {
        console.log("👥 Match presence update:", presenceEvent);
      };

      await fetchOpenMatches(c, sess);
      await fetchLeaderboard(c, sess);
    } catch (err) {
      console.error("❌ Connection failed:", err);
      setStatus("Connection failed");
    }
  }

  async function createMatch() {
    try {
      if (!client || !session || !socket) return;

      const res = await client.rpc(
        session,
        "create_match_rpc",
        JSON.stringify({
          timed_mode: timedMode,
        }),
      );

      const data = JSON.parse(res.payload);
      console.log("🎮 Match created:", data);

      const m = await socket.joinMatch(data.match_id);
      setMatch(m);
      setMatchIdInput(data.match_id);

      setStatus("Match created. Waiting for another player...");
      await fetchOpenMatches(client, session);
    } catch (err) {
      console.error("❌ Failed to create match:", err);
    }
  }

  async function joinMatchById() {
    try {
      if (!socket || !matchIdInput.trim()) return;

      const m = await socket.joinMatch(matchIdInput.trim());
      setMatch(m);
      setStatus("Joined match successfully.");
    } catch (err) {
      console.error("❌ Failed to join match:", err);
      alert("Invalid or unavailable match ID");
    }
  }

  async function autoMatchmake() {
    try {
      if (!client || !session || !socket) return;

      const res = await client.rpc(session, "find_or_create_match_rpc", "{}");
      const data = JSON.parse(res.payload);

      const m = await socket.joinMatch(data.match_id);
      setMatch(m);
      setMatchIdInput(data.match_id);

      setStatus(
        data.mode === "created_new"
          ? "Created a new match. Waiting for opponent..."
          : "Joined an available match!",
      );

      await fetchOpenMatches(client, session);
    } catch (err) {
      console.error("❌ Auto matchmaking failed:", err);
    }
  }

  async function fetchOpenMatches(c = client, s = session) {
    try {
      if (!c || !s) return;

      const res = await c.rpc(s, "list_matches_rpc", "{}");
      const data = JSON.parse(res.payload);
      setOpenMatches(data.matches || []);
    } catch (err) {
      console.error("❌ Failed to fetch open matches:", err);
    }
  }

  async function fetchLeaderboard(c = client, s = session) {
    try {
      if (!c || !s) return;

      const res = await c.rpc(s, "get_leaderboard_rpc", "{}");
      const data = JSON.parse(res.payload);
      setLeaderboard(data.records || []);
    } catch (err) {
      console.error("❌ Failed to fetch leaderboard:", err);
    }
  }

  async function makeMove(row, col) {
    if (!socket || !match) return;

    if (board[row][col] !== "") return;
    if (winner) return;
    if (symbol !== turn) {
      alert("Not your turn");
      return;
    }

    try {
      await socket.sendMatchState(
        match.match_id,
        1,
        JSON.stringify({ row, col }),
      );
    } catch (err) {
      console.error("❌ Failed to send move:", err);
    }
  }

  function resetBoardUI() {
    setBoard([
      ["", "", ""],
      ["", "", ""],
      ["", "", ""],
    ]);
    setTurn("X");
    setWinner("");
    setPlayers([]);
    setSymbol("");
    setMatch(null);
    setMatchIdInput("");
    setStatus("Choose an option.");
  }

  return (
    <div className="app">
      <div className="container">
        <h1>✨ Multiplayer Tic-Tac-Toe</h1>

        <div className="card">
          <p>
            <strong>Status:</strong> {status}
          </p>
          <p>
            <strong>Username:</strong> {username || "..."}
          </p>
          <p>
            <strong>Your Symbol:</strong> {symbol || "-"}
          </p>
          <p>
            <strong>Current Turn:</strong> {turn}
          </p>
          {winner && (
            <p className="winner">
              <strong>
                {winner === "draw" ? "🤝 It's a Draw!" : `🏆 Winner: ${winner}`}
              </strong>
            </p>
          )}
        </div>

        <div className="controls card">
          <h3>🎮 Game Controls</h3>

          <label className="checkbox">
            <input
              type="checkbox"
              checked={timedMode}
              onChange={(e) => setTimedMode(e.target.checked)}
            />
            Enable Timed Mode (30s per move)
          </label>

          <div className="button-group">
            <button onClick={createMatch}>Create Match</button>
            <button onClick={autoMatchmake}>Auto Matchmaking</button>
            <button onClick={() => fetchOpenMatches()}>Refresh Rooms</button>
            <button onClick={() => fetchLeaderboard()}>
              Refresh Leaderboard
            </button>
            <button onClick={resetBoardUI}>Reset UI</button>
          </div>

          <div className="join-section">
            <input
              type="text"
              placeholder="Enter Match ID"
              value={matchIdInput}
              onChange={(e) => setMatchIdInput(e.target.value)}
            />
            <button onClick={joinMatchById}>Join Match</button>
          </div>
        </div>

        <div className="card">
          <h3>📋 Open Matches</h3>
          {openMatches.length === 0 ? (
            <p>No open matches</p>
          ) : (
            <div className="match-list">
              {openMatches.map((m, idx) => (
                <div key={idx} className="match-item">
                  <span>{m.match_id}</span>
                  <span>Players: {m.size}</span>
                  <button
                    onClick={() => {
                      setMatchIdInput(m.match_id);
                    }}
                  >
                    Use ID
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <h3>👥 Players</h3>
          {players.length === 0 ? (
            <p>No players joined yet</p>
          ) : (
            <ul>
              {players.map((p, i) => (
                <li key={i}>
                  {p.username} ({p.symbol || "-"})
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="board">
          {board.map((r, i) =>
            r.map((c, j) => (
              <div
                key={`${i}-${j}`}
                className={`cell ${c === "X" ? "x" : c === "O" ? "o" : ""}`}
                onClick={() => makeMove(i, j)}
              >
                {c}
              </div>
            )),
          )}
        </div>

        <div className="card">
          <h3>🏆 Leaderboard</h3>
          {leaderboard.length === 0 ? (
            <p>No leaderboard data yet</p>
          ) : (
            <div className="leaderboard">
              {leaderboard.map((entry, idx) => (
                <div key={idx} className="leaderboard-item">
                  <span>#{idx + 1}</span>
                  <span>{entry.username || entry.owner_id}</span>
                  <span>Score: {entry.score}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
