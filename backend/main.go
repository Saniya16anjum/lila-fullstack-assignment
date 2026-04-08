package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"time"

	"github.com/heroiclabs/nakama-common/runtime"
)

const (
	LeaderboardID = "tic_tac_toe_leaderboard"
)

type TicTacToeState struct {
	Board         [3][3]string `json:"board"`
	Turn          string       `json:"turn"`
	Players       []PlayerInfo `json:"players"`
	Winner        string       `json:"winner,omitempty"`
	Status        string       `json:"status"` // waiting | playing | finished
	PlayerX       string       `json:"player_x,omitempty"`
	PlayerO       string       `json:"player_o,omitempty"`
	MatchID       string       `json:"match_id,omitempty"`
	LastMoveAt    int64        `json:"last_move_at,omitempty"`
	TimedMode     bool         `json:"timed_mode"`
	TurnTimeLimit int64        `json:"turn_time_limit"` // seconds
}

type PlayerInfo struct {
	UserID   string `json:"user_id"`
	Username string `json:"username"`
	Symbol   string `json:"symbol,omitempty"`
}

type TicTacToeMatch struct{}

type Move struct {
	Row int `json:"row"`
	Col int `json:"col"`
}

type MatchCreateParams struct {
	TimedMode bool `json:"timed_mode"`
}

func InitModule(ctx context.Context, logger runtime.Logger, db *sql.DB, nk runtime.NakamaModule, initializer runtime.Initializer) error {
	logger.Info("Registering Tic-Tac-Toe authoritative match...")

	// Register authoritative match handler
	if err := initializer.RegisterMatch("tic_tac_toe", func(ctx context.Context, logger runtime.Logger, db *sql.DB, nk runtime.NakamaModule) (runtime.Match, error) {
		return &TicTacToeMatch{}, nil
	}); err != nil {
		return err
	}

	// Register RPCs
	if err := initializer.RegisterRpc("create_match_rpc", rpcCreateMatch); err != nil {
		return err
	}
	if err := initializer.RegisterRpc("list_matches_rpc", rpcListMatches); err != nil {
		return err
	}
	if err := initializer.RegisterRpc("find_or_create_match_rpc", rpcFindOrCreateMatch); err != nil {
		return err
	}
	if err := initializer.RegisterRpc("get_leaderboard_rpc", rpcGetLeaderboard); err != nil {
		return err
	}

	logger.Info("Tic-Tac-Toe module loaded successfully")
	return nil
}

func (m *TicTacToeMatch) MatchInit(
	ctx context.Context,
	logger runtime.Logger,
	db *sql.DB,
	nk runtime.NakamaModule,
	params map[string]interface{},
) (interface{}, int, string) {

	timedMode := false
	if val, ok := params["timed_mode"].(bool); ok {
		timedMode = val
	}

	state := &TicTacToeState{
		Board:         [3][3]string{},
		Turn:          "X",
		Players:       []PlayerInfo{},
		Status:        "waiting",
		Winner:        "",
		LastMoveAt:    time.Now().Unix(),
		TimedMode:     timedMode,
		TurnTimeLimit: 30,
	}

	logger.Info("Match initialized")
	return state, 1, "tic_tac_toe"
}

func (m *TicTacToeMatch) MatchJoinAttempt(
	ctx context.Context,
	logger runtime.Logger,
	db *sql.DB,
	nk runtime.NakamaModule,
	dispatcher runtime.MatchDispatcher,
	tick int64,
	state interface{},
	presence runtime.Presence,
	metadata map[string]string,
) (interface{}, bool, string) {

	s := state.(*TicTacToeState)

	if len(s.Players) >= 2 {
		return s, false, "Match is full"
	}

	for _, p := range s.Players {
		if p.UserID == presence.GetUserId() {
			return s, false, "Already joined"
		}
	}

	return s, true, ""
}

func (m *TicTacToeMatch) MatchJoin(
	ctx context.Context,
	logger runtime.Logger,
	db *sql.DB,
	nk runtime.NakamaModule,
	dispatcher runtime.MatchDispatcher,
	tick int64,
	state interface{},
	presences []runtime.Presence,
) interface{} {

	s := state.(*TicTacToeState)

	for _, p := range presences {
		player := PlayerInfo{
			UserID:   p.GetUserId(),
			Username: p.GetUsername(),
		}

		if len(s.Players) == 0 {
			player.Symbol = "X"
			s.PlayerX = p.GetUserId()
		} else if len(s.Players) == 1 {
			player.Symbol = "O"
			s.PlayerO = p.GetUserId()
		}

		s.Players = append(s.Players, player)
		logger.Info("Player joined: %s (%s)", p.GetUsername(), player.Symbol)
	}

	if len(s.Players) == 2 {
		s.Status = "playing"
	} else {
		s.Status = "waiting"
	}

	broadcastState(dispatcher, s, logger)
	return s
}

func (m *TicTacToeMatch) MatchLeave(
	ctx context.Context,
	logger runtime.Logger,
	db *sql.DB,
	nk runtime.NakamaModule,
	dispatcher runtime.MatchDispatcher,
	tick int64,
	state interface{},
	presences []runtime.Presence,
) interface{} {

	s := state.(*TicTacToeState)

	for _, leaving := range presences {
		newPlayers := []PlayerInfo{}
		for _, p := range s.Players {
			if p.UserID != leaving.GetUserId() {
				newPlayers = append(newPlayers, p)
			}
		}
		s.Players = newPlayers

		if leaving.GetUserId() == s.PlayerX {
			s.PlayerX = ""
		}
		if leaving.GetUserId() == s.PlayerO {
			s.PlayerO = ""
		}

		logger.Info("Player left: %s", leaving.GetUserId())
	}

	if s.Winner == "" && s.Status == "playing" {
		s.Status = "waiting"
	}

	broadcastState(dispatcher, s, logger)
	return s
}

func (m *TicTacToeMatch) MatchLoop(
	ctx context.Context,
	logger runtime.Logger,
	db *sql.DB,
	nk runtime.NakamaModule,
	dispatcher runtime.MatchDispatcher,
	tick int64,
	state interface{},
	messages []runtime.MatchData,
) interface{} {

	s := state.(*TicTacToeState)

	if s.TimedMode && s.Status == "playing" && s.Winner == "" {
		now := time.Now().Unix()
		if now-s.LastMoveAt >= s.TurnTimeLimit {
			if s.Turn == "X" {
				s.Winner = "O"
			} else {
				s.Winner = "X"
			}
			s.Status = "finished"
			logger.Info("Player timed out. Winner: %s", s.Winner)
			broadcastState(dispatcher, s, logger)
			return s
		}
	}

	for _, msg := range messages {
		if s.Status != "playing" || s.Winner != "" {
			continue
		}

		var move Move
		if err := json.Unmarshal(msg.GetData(), &move); err != nil {
			logger.Error("Invalid move data")
			continue
		}

		playerSymbol := getPlayerSymbol(s, msg.GetUserId())

		if playerSymbol == "" || playerSymbol != s.Turn {
			logger.Warn("Rejected move: not player's turn or invalid player")
			continue
		}

		if move.Row < 0 || move.Row > 2 || move.Col < 0 || move.Col > 2 {
			logger.Warn("Rejected move: invalid cell")
			continue
		}

		if s.Board[move.Row][move.Col] != "" {
			logger.Warn("Rejected move: cell already occupied")
			continue
		}

		s.Board[move.Row][move.Col] = playerSymbol
		s.LastMoveAt = time.Now().Unix()

		winner := checkWinner(s.Board)
		if winner != "" {
			s.Winner = winner
			s.Status = "finished"

			if winner == "X" {
				updateLeaderboard(ctx, logger, nk, s.PlayerX, 1)
				updateLeaderboard(ctx, logger, nk, s.PlayerO, 0)
			} else if winner == "O" {
				updateLeaderboard(ctx, logger, nk, s.PlayerO, 1)
				updateLeaderboard(ctx, logger, nk, s.PlayerX, 0)
			}
		} else {
			if s.Turn == "X" {
				s.Turn = "O"
			} else {
				s.Turn = "X"
			}
		}

		broadcastState(dispatcher, s, logger)
	}

	return s
}

func (m *TicTacToeMatch) MatchTerminate(
	ctx context.Context,
	logger runtime.Logger,
	db *sql.DB,
	nk runtime.NakamaModule,
	dispatcher runtime.MatchDispatcher,
	tick int64,
	state interface{},
	graceSeconds int,
) interface{} {
	logger.Info("Match terminated")
	return state
}

func (m *TicTacToeMatch) MatchSignal(
	ctx context.Context,
	logger runtime.Logger,
	db *sql.DB,
	nk runtime.NakamaModule,
	dispatcher runtime.MatchDispatcher,
	tick int64,
	state interface{},
	data string,
) (interface{}, string) {
	return state, "signal received"
}

func rpcCreateMatch(ctx context.Context, logger runtime.Logger, db *sql.DB, nk runtime.NakamaModule, payload string) (string, error) {
	var params MatchCreateParams
	_ = json.Unmarshal([]byte(payload), &params)

	matchID, err := nk.MatchCreate(ctx, "tic_tac_toe", map[string]interface{}{
		"timed_mode": params.TimedMode,
	})
	if err != nil {
		logger.Error("Failed to create match: %v", err)
		return "", err
	}

	resp := map[string]interface{}{
		"match_id":   matchID,
		"timed_mode": params.TimedMode,
	}
	out, _ := json.Marshal(resp)
	return string(out), nil
}

func rpcListMatches(ctx context.Context, logger runtime.Logger, db *sql.DB, nk runtime.NakamaModule, payload string) (string, error) {
	limit := 20
	authoritative := true
	label := ""

	matches, err := nk.MatchList(ctx, limit, authoritative, label, nil, nil, "")
	if err != nil {
		logger.Error("Failed to list matches: %v", err)
		return "", err
	}

	resp := map[string]interface{}{
		"matches": matches,
	}
	out, _ := json.Marshal(resp)
	return string(out), nil
}

func rpcFindOrCreateMatch(ctx context.Context, logger runtime.Logger, db *sql.DB, nk runtime.NakamaModule, payload string) (string, error) {
	limit := 20
	authoritative := true
	label := ""

	matches, err := nk.MatchList(ctx, limit, authoritative, label, nil, nil, "")
	if err != nil {
		logger.Error("Failed to list matches: %v", err)
		return "", err
	}

	for _, m := range matches {
		if m.Size < 2 {
			resp := map[string]interface{}{
				"match_id": m.MatchId,
				"mode":     "joined_existing",
			}
			out, _ := json.Marshal(resp)
			return string(out), nil
		}
	}

	matchID, err := nk.MatchCreate(ctx, "tic_tac_toe", map[string]interface{}{
		"timed_mode": false,
	})
	if err != nil {
		logger.Error("Failed to create match: %v", err)
		return "", err
	}

	resp := map[string]interface{}{
		"match_id": matchID,
		"mode":     "created_new",
	}
	out, _ := json.Marshal(resp)
	return string(out), nil
}

func rpcGetLeaderboard(ctx context.Context, logger runtime.Logger, db *sql.DB, nk runtime.NakamaModule, payload string) (string, error) {
	records, _, _, _, err := nk.LeaderboardRecordsList(ctx, LeaderboardID, []string{}, 10, "", 0)
	if err != nil {
		logger.Error("Failed to fetch leaderboard: %v", err)
		return "", err
	}

	resp := map[string]interface{}{
		"records": records,
	}
	out, _ := json.Marshal(resp)
	return string(out), nil
}

func broadcastState(dispatcher runtime.MatchDispatcher, state *TicTacToeState, logger runtime.Logger) {
	payload, err := json.Marshal(state)
	if err != nil {
		logger.Error("Failed to marshal state: %v", err)
		return
	}
	_ = dispatcher.BroadcastMessage(1, payload, nil, nil, true)
}

func getPlayerSymbol(state *TicTacToeState, userID string) string {
	if userID == state.PlayerX {
		return "X"
	}
	if userID == state.PlayerO {
		return "O"
	}
	return ""
}

func updateLeaderboard(ctx context.Context, logger runtime.Logger, nk runtime.NakamaModule, ownerID string, score int64) {
	if ownerID == "" {
		return
	}

	_, err := nk.LeaderboardRecordWrite(ctx, LeaderboardID, ownerID, "", score, 0, nil, nil)
	if err != nil {
		logger.Warn("Failed to update leaderboard for %s: %v", ownerID, err)
	}
}

func checkWinner(board [3][3]string) string {
	for i := 0; i < 3; i++ {
		if board[i][0] != "" && board[i][0] == board[i][1] && board[i][1] == board[i][2] {
			return board[i][0]
		}
	}

	for i := 0; i < 3; i++ {
		if board[0][i] != "" && board[0][i] == board[1][i] && board[1][i] == board[2][i] {
			return board[0][i]
		}
	}

	if board[0][0] != "" && board[0][0] == board[1][1] && board[1][1] == board[2][2] {
		return board[0][0]
	}
	if board[0][2] != "" && board[0][2] == board[1][1] && board[1][1] == board[2][0] {
		return board[0][2]
	}

	full := true
	for i := 0; i < 3; i++ {
		for j := 0; j < 3; j++ {
			if board[i][j] == "" {
				full = false
			}
		}
	}
	if full {
		return "draw"
	}

	return ""
}