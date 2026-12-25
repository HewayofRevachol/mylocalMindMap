package db

import (
	"context"
	"database/sql"
	_ "embed"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

//go:embed migrations.sql
var migrationsSQL string

type Database struct {
	SQL  *sql.DB
	Path string
}

func Open(dbPath string) (*Database, error) {
	if dbPath != ":memory:" {
		if err := os.MkdirAll(filepath.Dir(dbPath), 0o755); err != nil {
			return nil, fmt.Errorf("create db dir: %w", err)
		}
	}

	dsn := buildDSN(dbPath)
	sqlDB, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	sqlDB.SetMaxOpenConns(1)
	sqlDB.SetMaxIdleConns(1)
	sqlDB.SetConnMaxLifetime(0)

	if err := sqlDB.Ping(); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}

	d := &Database{SQL: sqlDB, Path: dbPath}
	if err := d.Migrate(); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("migrate sqlite: %w", err)
	}
	return d, nil
}

func buildDSN(dbPath string) string {
	params := url.Values{}
	params.Add("_pragma", "journal_mode(WAL)")
	params.Add("_pragma", "synchronous(NORMAL)")
	params.Add("_pragma", "foreign_keys(1)")
	params.Add("_pragma", "busy_timeout(5000)")
	if dbPath == ":memory:" {
		return "file::memory:?cache=shared&" + params.Encode()
	}
	absPath, err := filepath.Abs(dbPath)
	if err == nil {
		dbPath = absPath
	}
	return "file:" + filepath.ToSlash(dbPath) + "?" + params.Encode()
}

func (d *Database) Migrate() error {
	if _, err := d.SQL.Exec(migrationsSQL); err != nil {
		return err
	}
	// Idempotent column migration for existing databases: separate learning-meta timestamp
	_, err := d.SQL.Exec(`ALTER TABLE nodes ADD COLUMN learning_updated_at INTEGER NOT NULL DEFAULT 0`)
	if err != nil && !strings.Contains(strings.ToLower(err.Error()), "duplicate column") {
		return err
	}
	return nil
}

func (d *Database) Checkpoint() error {
	_, err := d.SQL.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`)
	return err
}

func (d *Database) Close() error {
	_ = d.Checkpoint()
	return d.SQL.Close()
}

// Backup uses SQLite native VACUUM INTO for a consistent WAL-safe hot snapshot.
func (d *Database) Backup(ctx context.Context, backupDir string, keep int) (string, error) {
	if d.Path == ":memory:" {
		return "", nil
	}
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		return "", fmt.Errorf("create backup dir: %w", err)
	}
	ts := time.Now().Format("20060102-150405")
	target := filepath.Join(backupDir, fmt.Sprintf("mindmap-backup-%s.db", ts))
	if _, err := os.Stat(target); err == nil {
		target = filepath.Join(backupDir, fmt.Sprintf("mindmap-backup-%s-%d.db", ts, time.Now().UnixNano()%10000))
	}
	escaped := strings.ReplaceAll(filepath.ToSlash(target), "'", "''")
	if _, err := d.SQL.ExecContext(ctx, fmt.Sprintf("VACUUM INTO '%s'", escaped)); err != nil {
		return "", fmt.Errorf("vacuum into: %w", err)
	}
	if keep > 0 {
		pruneBackups(backupDir, keep)
	}
	return target, nil
}

func pruneBackups(backupDir string, keep int) {
	entries, err := os.ReadDir(backupDir)
	if err != nil {
		return
	}
	var files []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasPrefix(e.Name(), "mindmap-backup-") && strings.HasSuffix(e.Name(), ".db") {
			files = append(files, filepath.Join(backupDir, e.Name()))
		}
	}
	sort.Strings(files)
	for len(files) > keep {
		_ = os.Remove(files[0])
		files = files[1:]
	}
}
