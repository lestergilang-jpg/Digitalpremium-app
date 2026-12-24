import axios from 'axios'
import { getStoredReferralCode } from './affiliate'
import { getActiveTrafficSessionId, getTrafficVisitorId } from './traffic-tracker'

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000'

export const CUSTOMER_TOKEN_STORAGE_KEY = 'customer_auth_token'

export const api = axios.create({
  baseURL: API_BASE_URL,
})

// Add interceptor to automatically add the x-tenant-id and customer Authorization headers
api.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    const hostname = window.location.hostname
    const normalizedHost = hostname.startsWith('www.') ? hostname.slice(4) : hostname
    const parts = normalizedHost.split('.')

    // 1. Prefer explicit query param or subdomain when not localhost
    const urlParams = new URLSearchParams(window.location.search)
    const queryTenant = urlParams.get('tenant')
    if (queryTenant) {
      config.headers['x-tenant-id'] = queryTenant
      localStorage.setItem('last_tenant', queryTenant)
    } else if (parts.length >= 3 && parts[0] !== 'localhost') {
      config.headers['x-tenant-id'] = parts[0]
      localStorage.setItem('last_tenant', parts[0])
    } else if (parts.length === 2 && parts[0] !== 'localhost') {
      config.headers['x-tenant-id'] = parts[0]
    } else {
      const savedTenant = localStorage.getItem('last_tenant')
      if (savedTenant) {
        config.headers['x-tenant-id'] = savedTenant
      }
    }

    const customerToken = localStorage.getItem(CUSTOMER_TOKEN_STORAGE_KEY)
    if (customerToken && !config.headers['Authorization']) {
      config.headers['Authorization'] = `Bearer ${customerToken}`
    }

    const trafficSessionId = getActiveTrafficSessionId()
    if (trafficSessionId && !config.headers['x-traffic-session']) {
      config.headers['x-traffic-session'] = trafficSessionId
    }

    const visitorId = getTrafficVisitorId()
    if (visitorId && !config.headers['x-traffic-visitor']) {
      config.headers['x-traffic-visitor'] = visitorId
    }

    const referralCode = getStoredReferralCode()
    if (referralCode && !config.headers['x-referral-code']) {
      config.headers['x-referral-code'] = referralCode
    }
  }
  return config
})
