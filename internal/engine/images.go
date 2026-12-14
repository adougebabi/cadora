package engine

import (
	"encoding/base64"
	"net/http"
	"os"
	"os/exec"
	"strconv"
)

// userContent preserves the text-only protocol and embeds the original bytes for vision requests.
func (inv Invocation) userContent(anthropic bool) (any, error) {
	if len(inv.Images) == 0 {
		return inv.Prompt, nil
	}
	blocks := []map[string]any{{"type": "text", "text": inv.Prompt}}
	for _, path := range inv.Images {
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, err
		}
		mime := http.DetectContentType(data)
		encoded := base64.StdEncoding.EncodeToString(data)
		if anthropic {
			blocks = append(blocks, map[string]any{"type": "image", "source": map[string]string{"type": "base64", "media_type": mime, "data": encoded}})
		} else {
			blocks = append(blocks, map[string]any{"type": "image_url", "image_url": map[string]string{"url": "data:" + mime + ";base64," + encoded}})
		}
	}
	return blocks, nil
}

// Shell integrations read original files on descriptors 3 onward. Their stdin remains the text brief.
func (inv Invocation) attachImageFiles(cmd *exec.Cmd) (func(), error) {
	closeFiles := func() {
		for _, f := range cmd.ExtraFiles {
			f.Close()
		}
	}
	for _, path := range inv.Images {
		f, err := os.Open(path)
		if err != nil {
			closeFiles()
			return nil, err
		}
		cmd.ExtraFiles = append(cmd.ExtraFiles, f)
	}
	if len(inv.Images) > 0 {
		cmd.Env = append(cmd.Env, "TASK_IMAGE_COUNT="+strconv.Itoa(len(inv.Images)))
	}
	return closeFiles, nil
}
