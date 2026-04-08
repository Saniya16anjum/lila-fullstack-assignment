const matchRegistry = {};

function InitModule(ctx, logger, nk, initializer) {
  logger.info("🚀 TicTacToe module loaded");

  initializer.registerRpc("create_match_rpc", createMatchRpc);
  initializer.registerRpc("find_or_create_match_rpc", findOrCreateMatchRpc);
  initializer.registerRpc("list_matches_rpc", listMatchesRpc);
  initializer.registerRpc("get_leaderboard_rpc", getLeaderboardRpc);

  initializer.registerMatch("tictactoe_match", {
    matchInit,
    matchJoinAttempt,
    matchJoin,
    matchLeave,
    matchLoop,
    matchTerminate,
    matchSignal,
  });
}

// -------------------- RPCs --------------------

function createMatchRpc(ctx, logger, nk, payload) {
  const userId = ctx.userId;
  const username = ctx.username || "Player";

  let data = {};
  if (payload) {
    try {
      data = JSON.parse(payload);
    } catch (e) {}
  }

  const timedMode = data.timed_mode || false;

  const matchId = nk.matchCreate("tictactoe_match", {
    creatorId: userId,
    creatorName: username,
    timedMode: timedMode,
  });

  matchRegistry[matchId] = {
    match_id: matchId,
    size: 0,
    timed_mode: timedMode,
    status: "open",
  };

  return JSON.stringify({
    match_id: matchId,
    timed_mode: timedMode,
  });
}

function findOrCreateMatchRpc(ctx, logger, nk, payload) {
  for (let matchId in matchRegistry) {
    const m = matchRegistry[matchId];
    if (m.status === "open" && m.size < 2) {
      return JSON.stringify({
        match_id: matchId,
        mode: "joined_existing",
      });
    }
  }

  const matchId = nk.matchCreate("tictactoe_match", {
    creatorId: ctx.userId,
    creatorName: ctx.username || "Player",
    timedMode: false,
  });

  matchRegistry[matchId] = {
    match_id: matchId,
    size: 0,
    timed_mode: false,
    status: "open",
  };

  return JSON.stringify({
    match_id: matchId,
    mode: "created_new",
  });
}

function listMatchesRpc(ctx, logger, nk, payload) {
  const matches = Object.values(matchRegistry).filter(
    (m) => m.status === "open",
  );
  return JSON.stringify({ matches });
}

function getLeaderboardRpc(ctx, logger, nk, payload) {
  return JSON.stringify({
    records: [],
  });
}

// -------------------- MATCH HANDLER --------------------

function emptyBoard() {
  return [
    ["", "", ""],
    ["", "", ""],
    ["", "", ""],
  ];
}

function checkWinner(board) {
  const lines = [
    [
      [0, 0],
      [0, 1],
      [0, 2],
    ],
    [
      [1, 0],
      [1, 1],
      [1, 2],
    ],
    [
      [2, 0],
      [2, 1],
      [2, 2],
    ],
    [
      [0, 0],
      [1, 0],
      [2, 0],
    ],
    [
      [0, 1],
      [1, 1],
      [2, 1],
    ],
    [
      [0, 2],
      [1, 2],
      [2, 2],
    ],
    [
      [0, 0],
      [1, 1],
      [2, 2],
    ],
    [
      [0, 2],
      [1, 1],
      [2, 0],
    ],
  ];

  for (let line of lines) {
    const [[a1, b1], [a2, b2], [a3, b3]] = line;
    const v = board[a1][b1];
    if (v && v === board[a2][b2] && v === board[a3][b3]) {
      return v;
    }
  }

  let full = true;
  for (let row of board) {
    for (let cell of row) {
      if (cell === "") full = false;
    }
  }

  return full ? "draw" : "";
}

function buildState(state) {
  return {
    board: state.board,
    turn: state.turn,
    winner: state.winner,
    players: state.players,
    status: state.status,
    timed_mode: state.timedMode,
  };
}

function matchInit(ctx, logger, nk, params) {
  const state = {
    board: emptyBoard(),
    turn: "X",
    winner: "",
    players: [],
    presences: {},
    status: "waiting",
    timedMode: params.timedMode || false,
  };

  return {
    state,
    tickRate: 1,
    label: "tictactoe_match",
  };
}

function matchJoinAttempt(
  ctx,
  logger,
  nk,
  dispatcher,
  tick,
  state,
  presence,
  metadata,
) {
  if (state.players.length >= 2) {
    return { state, accept: false, rejectMessage: "Match full" };
  }

  return { state, accept: true };
}

function matchJoin(ctx, logger, nk, dispatcher, tick, state, presences) {
  for (let p of presences) {
    state.presences[p.userId] = p;

    if (!state.players.find((x) => x.user_id === p.userId)) {
      const symbol = state.players.length === 0 ? "X" : "O";
      state.players.push({
        user_id: p.userId,
        username: p.username,
        symbol: symbol,
      });
    }
  }

  if (state.players.length === 1) {
    state.status = "waiting";
  } else if (state.players.length === 2) {
    state.status = "playing";
  }

  if (matchRegistry[ctx.matchId]) {
    matchRegistry[ctx.matchId].size = state.players.length;
    matchRegistry[ctx.matchId].status =
      state.players.length < 2 ? "open" : "playing";
  }

  const message = JSON.stringify(buildState(state));
  dispatcher.broadcastMessage(1, message);

  return { state };
}

function matchLeave(ctx, logger, nk, dispatcher, tick, state, presences) {
  for (let p of presences) {
    delete state.presences[p.userId];
    state.players = state.players.filter((x) => x.user_id !== p.userId);
  }

  if (state.players.length < 2 && !state.winner) {
    state.status = "waiting";
  }

  if (matchRegistry[ctx.matchId]) {
    matchRegistry[ctx.matchId].size = state.players.length;
    matchRegistry[ctx.matchId].status =
      state.players.length < 2 ? "open" : "playing";
  }

  const message = JSON.stringify(buildState(state));
  dispatcher.broadcastMessage(1, message);

  return { state };
}

function matchLoop(ctx, logger, nk, dispatcher, tick, state, messages) {
  for (let msg of messages) {
    if (state.status !== "playing") continue;
    if (state.winner) continue;

    const player = state.players.find((p) => p.user_id === msg.sender.userId);
    if (!player) continue;
    if (player.symbol !== state.turn) continue;

    let move;
    try {
      move = JSON.parse(msg.data);
    } catch (e) {
      continue;
    }

    const row = move.row;
    const col = move.col;

    if (row < 0 || row > 2 || col < 0 || col > 2) continue;
    if (state.board[row][col] !== "") continue;

    state.board[row][col] = player.symbol;

    const result = checkWinner(state.board);
    if (result) {
      state.winner = result;
      state.status = "finished";

      if (matchRegistry[ctx.matchId]) {
        matchRegistry[ctx.matchId].status = "finished";
      }
    } else {
      state.turn = state.turn === "X" ? "O" : "X";
    }

    const message = JSON.stringify(buildState(state));
    dispatcher.broadcastMessage(1, message);
  }

  return { state };
}

function matchTerminate(
  ctx,
  logger,
  nk,
  dispatcher,
  tick,
  state,
  graceSeconds,
) {
  delete matchRegistry[ctx.matchId];
  return { state };
}

function matchSignal(ctx, logger, nk, dispatcher, tick, state, data) {
  return { state, data: "signal received" };
}
