package pm

import (
	"fmt"
	"strings"
)

// usecaseError: every task says how the person will see that it works (store/usecase.go), or that he sees no
// change. Only where a verify bot can turn it into a script.
func (t *tools) usecaseError(in dispatchArgs) error {
	if !t.st.UsecasesPossible(t.projectID) {
		return nil
	}
	for _, x := range in.Tasks {
		if x.Usecase != nil && strings.TrimSpace(x.Usecase.Text) != "" || strings.TrimSpace(x.NoUsecase) != "" {
			continue
		}
		return fmt.Errorf("「%s」要写 usecase：用他听得懂的话写「做什么，应该看到什么」，验收 bot 会照着它复现和验收。他看不出任何变化的任务（重构、文案、配置、只补测试）在 no_usecase_reason 里说明", x.Title)
	}
	return nil
}
