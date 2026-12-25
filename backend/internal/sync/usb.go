package lansync

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

type USBDevice struct {
	Serial   string `json:"serial"`
	State    string `json:"state"`
	Model    string `json:"model"`
	Reversed bool   `json:"reversed"`
	Error    string `json:"error,omitempty"`
}

type USBStatus struct {
	ADBFound   bool        `json:"adb_found"`
	ADBPath    string      `json:"adb_path,omitempty"`
	Port       int         `json:"port"`
	ReverseURL string      `json:"reverse_url"`
	Devices    []USBDevice `json:"devices"`
	Message    string      `json:"message,omitempty"`
}

func findADB() string {
	if p, err := exec.LookPath("adb"); err == nil && p != "" {
		return p
	}
	exe := "adb"
	if runtime.GOOS == "windows" {
		exe = "adb.exe"
	}
	candidates := make([]string, 0, 4)
	if home := os.Getenv("ANDROID_HOME"); home != "" {
		candidates = append(candidates, filepath.Join(home, "platform-tools", exe))
	}
	if sdk := os.Getenv("ANDROID_SDK_ROOT"); sdk != "" {
		candidates = append(candidates, filepath.Join(sdk, "platform-tools", exe))
	}
	if localApp := os.Getenv("LOCALAPPDATA"); localApp != "" {
		candidates = append(candidates, filepath.Join(localApp, "Android", "Sdk", "platform-tools", exe))
	}
	if userHome, err := os.UserHomeDir(); err == nil && userHome != "" {
		candidates = append(candidates, filepath.Join(userHome, "AppData", "Local", "Android", "Sdk", "platform-tools", exe))
	}
	for _, c := range candidates {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c
		}
	}
	return ""
}

func parseADBDevicesOutput(raw string) []USBDevice {
	out := make([]USBDevice, 0)
	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "List of devices") || strings.HasPrefix(line, "*") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		dev := USBDevice{Serial: fields[0], State: fields[1]}
		for _, f := range fields[2:] {
			if strings.HasPrefix(f, "model:") {
				dev.Model = strings.ReplaceAll(strings.TrimPrefix(f, "model:"), "_", " ")
			}
		}
		if dev.Model == "" {
			dev.Model = dev.Serial
		}
		out = append(out, dev)
	}
	return out
}

func (m *Manager) GetUSBStatus(ctx context.Context) (*USBStatus, error) {
	adbPath := findADB()
	st := &USBStatus{
		ADBFound:   adbPath != "",
		ADBPath:    adbPath,
		Port:       m.port,
		ReverseURL: fmt.Sprintf("http://127.0.0.1:%d", m.port),
		Devices:    make([]USBDevice, 0),
	}
	if adbPath == "" {
		st.Message = "未检测到 adb.exe（可安装 Android Platform-Tools，或直接使用下方离线同步包）"
		return st, nil
	}
	cmdCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(cmdCtx, adbPath, "devices", "-l").CombinedOutput()
	if err != nil {
		st.Message = fmt.Sprintf("执行 adb 失败：%v", err)
		return st, nil
	}
	st.Devices = parseADBDevicesOutput(string(out))
	if len(st.Devices) == 0 {
		st.Message = "未检测到已连接的 USB Android 设备，请插好数据线并开启「USB 调试」"
	}
	return st, nil
}

func (m *Manager) ConnectUSB(ctx context.Context) (*USBStatus, *AdminSyncStatus, error) {
	adminSt, err := m.Enable()
	if err != nil {
		return nil, nil, err
	}
	usbSt, err := m.GetUSBStatus(ctx)
	if err != nil || !usbSt.ADBFound {
		return usbSt, adminSt, err
	}
	spec := fmt.Sprintf("tcp:%d", m.port)
	readyCount := 0
	for i := range usbSt.Devices {
		dev := &usbSt.Devices[i]
		if dev.State != "device" {
			if dev.State == "unauthorized" {
				dev.Error = "请在手机屏幕上点击「允许 USB 调试」后重试"
			} else {
				dev.Error = "设备当前状态为 " + dev.State
			}
			continue
		}
		cmdCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		out, err := exec.CommandContext(cmdCtx, usbSt.ADBPath, "-s", dev.Serial, "reverse", spec, spec).CombinedOutput()
		cancel()
		if err != nil {
			dev.Error = strings.TrimSpace(string(out))
			if dev.Error == "" {
				dev.Error = err.Error()
			}
		} else {
			dev.Reversed = true
			readyCount++
		}
	}
	if readyCount > 0 {
		usbSt.Message = fmt.Sprintf("已为 %d 台设备建立 USB 同步隧道（%s）", readyCount, usbSt.ReverseURL)
	}
	return usbSt, adminSt, nil
}

func (m *Manager) ExportOfflineSyncBundle(ctx context.Context) (*ExchangeResponse, error) {
	return m.Exchange(ctx, "", ExchangeRequest{
		ClientTime:       time.Now().UnixMilli(),
		KnownMapVersions: map[string]string{},
	})
}

func (m *Manager) ImportOfflineClientBundle(ctx context.Context, req ExchangeRequest) (*ExchangeResponse, error) {
	return m.Exchange(ctx, "", req)
}
