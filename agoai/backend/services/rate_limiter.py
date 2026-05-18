from collections import defaultdict
from datetime import datetime, timedelta
import os


class RateLimiter:
    def __init__(self, max_requests_per_hour=20):
        self.max_requests = max_requests_per_hour
        self._requests = defaultdict(list)

    def is_allowed(self, ip):
        now = datetime.utcnow()
        window_start = now - timedelta(hours=1)
        self._requests[ip] = [t for t in self._requests[ip] if t > window_start]
        count = len(self._requests[ip])
        remaining = self.max_requests - count
        if count >= self.max_requests:
            oldest = min(self._requests[ip])
            wait = int(((oldest + timedelta(hours=1)) - now).total_seconds() / 60) + 1
            return (
                False,
                {
                    "allowed": False,
                    "limit": self.max_requests,
                    "remaining": 0,
                    "reset_in_minutes": wait,
                },
            )
        self._requests[ip].append(now)
        return True, {"allowed": True, "limit": self.max_requests, "remaining": remaining - 1}


limiter = RateLimiter(max_requests_per_hour=int(os.getenv("RATE_LIMIT_PER_HOUR", "20")))
