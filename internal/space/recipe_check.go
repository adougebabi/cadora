package space

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// ValidateRecipe checks a candidate recipe as data, using the verifier's parser.
func ValidateRecipe(file string) error {
	raw, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	recipe, err := parseRecipe(raw)
	if err != nil {
		return err
	}
	if _, ok := previewService(recipe); !ok {
		return fmt.Errorf("验收配方 %s 没有可用的预览服务", file)
	}
	return nil
}

// CheckTargetPreview fetches a fresh copy of the target branch and probes the
// configured preview in isolation from any task and its checkout.
func CheckTargetPreview(ctx context.Context, repo, target string) (string, error) {
	dir, err := os.MkdirTemp("", "cadora-preview-check-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	work := filepath.Join(dir, "checkout")
	if out, err := gitBatch(ctx, "", "clone", "--quiet", "--no-tags", "--single-branch", "--branch", target, "--", repo, work); err != nil {
		return "", fmt.Errorf("拉取目标分支 %s：%w\n%s", target, err, out)
	}
	head, err := git(ctx, work, "rev-parse", "--verify", "HEAD")
	if err != nil {
		return "", err
	}
	recipe, ok, err := loadRecipe(ctx, work, target)
	if err != nil {
		return "", err
	}
	if !ok {
		return "", fmt.Errorf("目标分支 %s 缺少验收配方 %s", target, flow.RecipePath)
	}
	sv, ok := previewService(recipe)
	if !ok {
		return "", fmt.Errorf("目标分支 %s 的验收配方没有可用的预览服务", target)
	}
	env, broken := startEnv(ctx, work, &Recipe{Setup: recipe.Setup, Services: []Service{sv}}, newReporter(nil, "", nil))
	defer env.stop()
	if broken != nil {
		return "", fmt.Errorf("%s：%s\n%s", broken.ID, broken.Summary, broken.Output)
	}
	health := env.healthURL(sv)
	if msg := env.httpCheck(ctx, model.HTTPCheck{URL: health}, 3*time.Second); msg != "" {
		return "", fmt.Errorf("预览服务 %s 健康检查失败：%s", sv.Name, msg)
	}
	return fmt.Sprintf("%s %s：预览服务 %s 健康检查通过（%s）", target, strings.TrimSpace(head), sv.Name, health), nil
}
