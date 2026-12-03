"""python -m segue  ->  starts the API and serves the built web app on http://localhost:8765"""

import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run("segue.api.app:app", host="127.0.0.1", port=int(os.environ.get("PORT", 8765)),
                reload=bool(os.environ.get("SEGUE_RELOAD")))
