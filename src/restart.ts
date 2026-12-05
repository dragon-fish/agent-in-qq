/** One process-wide restart, shared by slash commands and agent tools. */
export type Supervisor = 'launchd' | 'schtasks'

export function restartSupervisor(value = process.env.CLAUDE_IN_QQ_SUPERVISOR): Supervisor | null {
  return value === 'launchd' || value === 'schtasks' ? value : null
}

export function validateRestartDelay(seconds: number): void {
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 300) {
    throw new Error('延迟必须是 0–300 的整数秒。')
  }
}

export function parseRestartArgs(arg: string): { delaySeconds: number; remark: string } {
  if (!/^--delay(?:\s|$)/.test(arg)) return { delaySeconds: 0, remark: arg }
  const match = /^--delay\s+(\d+)(?:\s+([\s\S]*))?$/.exec(arg)
  if (!match) throw new Error('用法：/restart [--delay 秒数] [附言]')
  const delaySeconds = Number(match[1])
  validateRestartDelay(delaySeconds)
  return { delaySeconds, remark: (match[2] ?? '').trim() }
}

export type RestartPlan = { restartAt: number; alreadyScheduled: boolean }

export class RestartController {
  private pending: { restartAt: number } | null = null

  constructor(private readonly deps: {
    supervisor(): Supervisor | null
    saveRemark(remark: string): void
    shutdown(): void
  }) {}

  async request(
    ownerPrivate: boolean,
    delaySeconds: number,
    remark: string,
    acknowledge?: (plan: RestartPlan) => Promise<void>,
  ): Promise<RestartPlan> {
    if (!ownerPrivate) throw new Error('只有主人私聊能重启 bridge。')
    if (!this.deps.supervisor()) {
      throw new Error('这个进程不是由系统服务启动的，退出后无法自动恢复，所以不执行。请先安装系统服务。')
    }
    validateRestartDelay(delaySeconds)
    if (this.pending) {
      const plan = { ...this.pending, alreadyScheduled: true }
      await acknowledge?.(plan)
      return plan
    }

    const plan = { restartAt: Date.now() + delaySeconds * 1000, alreadyScheduled: false }
    // Reserve before awaiting the reply so concurrent calls cannot add timers.
    this.pending = plan
    try {
      await acknowledge?.(plan)
      if (remark) this.deps.saveRemark(remark)
      setTimeout(() => this.deps.shutdown(), Math.max(0, plan.restartAt - Date.now()))
      return plan
    } catch (err) {
      this.pending = null
      throw err
    }
  }
}

export function restartMessage(plan: RestartPlan): string {
  const seconds = Math.max(0, Math.ceil((plan.restartAt - Date.now()) / 1000))
  return plan.alreadyScheduled
    ? `🔄 已安排重启（剩余 ${seconds} 秒），保留原定时间和附言。`
    : seconds ? `🔄 已安排 ${seconds} 秒后重启，系统服务会重新启动 bridge。`
      : '🔄 正在重启，系统服务会重新启动 bridge。'
}
