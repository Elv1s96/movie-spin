import axios from 'axios'

export const http = axios.create({
  baseURL: '/api',
})

// Додаємо JWT власника з localStorage до кожного запиту. Заголовок, виставлений
// у самому виклику, не чіпаємо — так гість ходить зі своїм токеном (Discord)
// навіть на пристрої, де в localStorage лежить чужий вхід власника.
http.interceptors.request.use((config) => {
  const token = localStorage.getItem('spin_token')
  if (token && !config.headers?.Authorization) {
    config.headers = config.headers ?? {}
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// Витягуємо зрозуміле повідомлення про помилку з відповіді бекенду.
export function apiError(e: unknown): string {
  if (axios.isAxiosError(e)) {
    const msg = e.response?.data?.message
    if (Array.isArray(msg)) return msg.join(', ')
    if (typeof msg === 'string') return msg
    return e.message
  }
  return 'Невідома помилка'
}
