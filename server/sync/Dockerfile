# The meeting point for Loafer's device sync: a static Go binary on a
# distroless image, run as an unprivileged user.
FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /loafer-sync .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /loafer-sync /loafer-sync
USER nonroot:nonroot
ENTRYPOINT ["/loafer-sync"]
