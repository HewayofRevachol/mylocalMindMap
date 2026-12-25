package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"mindmap-local/backend/internal/api"
	"mindmap-local/backend/internal/db"
	"mindmap-local/backend/internal/repo"
	"mindmap-local/backend/internal/srs"
	lansync "mindmap-local/backend/internal/sync"
	"mindmap-local/backend/internal/web"
)

func main() {
	defaultPort := os.Getenv("PORT")
	if defaultPort == "" {
		defaultPort = "8080"
	}
	defaultDB := os.Getenv("DB_PATH")
	if defaultDB == "" {
		defaultDB = filepath.Join("data", "mindmap.db")
	}
	defaultBackupDir := os.Getenv("BACKUP_DIR")
	if defaultBackupDir == "" {
		defaultBackupDir = filepath.Join("data", "backups")
	}

	port := flag.String("port", defaultPort, "HTTP listen port on 127.0.0.1")
	syncPortFlag := flag.Int("sync-port", 0, "LAN sync HTTP port (default: port + 1)")
	dbPath := flag.String("db", defaultDB, "SQLite database path")
	backupDir := flag.String("backup-dir", defaultBackupDir, "Hot backup directory")
	flag.Parse()

	database, err := db.Open(*dbPath)
	if err != nil {
		log.Fatalf("failed to open database: %v", err)
	}
	defer func() {
		if err := database.Close(); err != nil {
			log.Printf("db close error: %v", err)
		}
	}()

	repository := repo.New(database.SQL)
	srsService := srs.New(database.SQL)

	// Startup soft-delete GC (30 days retention)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if n, err := repository.CleanupSoftDeleted(ctx, 30*24*time.Hour); err != nil {
			log.Printf("soft-delete gc error: %v", err)
		} else if n > 0 {
			log.Printf("soft-delete gc purged %d expired rows", n)
		}
	}()

	// Periodic hot backup via VACUUM INTO every 30 minutes
	stopBg := make(chan struct{})
	go func() {
		ticker := time.NewTicker(30 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
				if path, err := database.Backup(ctx, *backupDir, 10); err != nil {
					log.Printf("periodic backup failed: %v", err)
				} else if path != "" {
					log.Printf("periodic hot backup saved: %s", path)
				}
				cancel()
			case <-stopBg:
				return
			}
		}
	}()

	syncPort := *syncPortFlag
	if syncPort <= 0 {
		if p, err := strconv.Atoi(*port); err == nil && p > 0 {
			syncPort = p + 1
		} else {
			syncPort = 18428
		}
	}
	syncMgr, err := lansync.NewManager(database.SQL, repository, srsService, syncPort)
	if err != nil {
		log.Fatalf("failed to init lan sync manager: %v", err)
	}
	syncMgr.AutoStartIfEnabled()

	mux := http.NewServeMux()
	apiServer := api.NewServer(database, repository, srsService, *backupDir)
	apiServer.SetSyncManager(syncMgr)
	apiServer.RegisterRoutes(mux)
	mux.Handle("/", web.Handler())

	addr := "127.0.0.1:" + *port
	srv := &http.Server{
		Addr:              addr,
		Handler:           api.LocalSecurityMiddleware(mux),
		ReadHeaderTimeout: 10 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		fmt.Printf("mindmap-local server listening on http://%s (db: %s)\n", addr, *dbPath)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			errCh <- err
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	select {
	case sig := <-sigCh:
		log.Printf("received signal %v, shutting down gracefully...", sig)
	case err := <-errCh:
		log.Printf("server error: %v", err)
	}

	close(stopBg)
	_ = syncMgr.Shutdown()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		log.Printf("http shutdown error: %v", err)
	}
	if err := database.Checkpoint(); err != nil {
		log.Printf("wal checkpoint error: %v", err)
	}
	log.Println("server stopped cleanly")
}
