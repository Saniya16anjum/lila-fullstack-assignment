# -----------------------------
# Stage 1: Build Go plugin
# -----------------------------
FROM golang:1.23.3-bookworm AS builder

WORKDIR /backend

# Copy go mod files
COPY backend/go.mod backend/go.sum ./

# Download dependencies
RUN go mod download

# Copy source code
COPY backend/. .

# Build Nakama plugin
RUN go build --trimpath --buildmode=plugin -o backend.so

# -----------------------------
# Stage 2: Final Nakama image
# -----------------------------
FROM heroiclabs/nakama:3.23.0

COPY --from=builder /backend/backend.so /nakama/data/modules/