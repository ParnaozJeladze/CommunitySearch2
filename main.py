from fastapi import FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from typing import Optional
import httpx
from ddgs import DDGS

app = FastAPI(title="CommunitySearch")

# Enable CORS for local development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount static files
app.mount("/static", StaticFiles(directory="static"), name="static")


@app.get("/")
async def root():
    return FileResponse("static/index.html")


def extract_domain(url: str) -> str:
    """Extract domain from URL."""
    try:
        from urllib.parse import urlparse
        parsed = urlparse(url)
        domain = parsed.netloc.lower()
        if domain.startswith("www."):
            domain = domain[4:]
        return domain
    except:
        return ""


def is_official_domain(url: str, query: str) -> bool:
    """Check if URL is the official domain for the query."""
    domain = extract_domain(url)
    query_lower = query.lower().strip()
    # Check if domain matches query (e.g., "facebook" -> "facebook.com")
    if not domain or not query_lower:
        return False
    # Remove common TLDs and check
    query_clean = query_lower.replace(" ", "")
    domain_base = domain.split(".")[0]
    # Direct match or domain starts with query
    if query_clean in domain or domain.startswith(query_clean):
        return True
    return False


@app.get("/api/search/web")
async def search_web(q: Optional[str] = Query(default="")):
    """Search using DuckDuckGo - returns exactly what DuckDuckGo shows with images."""
    if not q:
        return {"results": []}

    try:
        with DDGS() as ddgs:
            results = []
            # Get up to 10 results
            for result in ddgs.text(q, max_results=10):
                url = result.get("href", "")
                title = result.get("title", "")
                description = result.get("body", "")

                # Try to get image/thumbnail from DuckDuckGo
                image_url = result.get("image", "")

                # Also try to extract from icon field if available
                if not image_url:
                    image_url = result.get("icon", "")

                results.append({
                    "title": title,
                    "url": url,
                    "description": description,
                    "image": image_url,
                    "source": "web",
                    "is_official": is_official_domain(url, q)
                })

            # Pin official domain to top if found (e.g., facebook.com for "facebook")
            official_results = [r for r in results if r.get("is_official")]
            other_results = [r for r in results if not r.get("is_official")]

            if official_results:
                results = official_results + other_results

            return {"results": results}

    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Search failed: {str(e)}")


def get_query_words(query: str) -> list:
    """Extract words with 4+ characters from query for filtering."""
    words = query.lower().split()
    return [w for w in words if len(w) >= 4]


def title_matches_query(title: str, query_words: list) -> bool:
    """Check if at least one query word appears in the title."""
    title_lower = title.lower()
    return any(word in title_lower for word in query_words)


@app.get("/api/search/reddit")
async def search_reddit(q: Optional[str] = Query(default="")):
    """Search Reddit - returns posts with titles matching query words."""
    if not q:
        return {"results": []}

    query_words = get_query_words(q)

    import httpx
    async with httpx.AsyncClient() as client:
        try:
            response = await client.get(
                "https://www.reddit.com/search.json",
                params={"q": q, "sort": "relevance", "limit": "10", "type": "link"},
                headers={"User-Agent": "CommunitySearch/1.0"},
                timeout=10.0
            )
            data = response.json()

            results = []
            for child in data.get("data", {}).get("children", []):
                post = child.get("data", {})

                title = post.get("title", "")
                body = post.get("selftext", "")
                score = post.get("score", 0)
                subreddit = post.get("subreddit", "")
                permalink = post.get("permalink", "")

                # Skip posts with score below 5
                if score < 5:
                    continue

                # Require at least one query word (4+ chars) in title
                if query_words and not title_matches_query(title, query_words):
                    continue

                # Create snippet from body or title
                snippet = (body or "")[:200]
                if len(body or "") > 200:
                    snippet += "..."

                results.append({
                    "title": title,
                    "subreddit": subreddit,
                    "score": score,
                    "url": f"https://reddit.com{permalink}",
                    "snippet": snippet,
                    "source": "reddit"
                })

            return {"results": results}

        except httpx.RequestError as e:
            raise HTTPException(status_code=500, detail=f"Reddit search failed: {str(e)}")


@app.get("/api/search/hackernews")
async def search_hackernews(q: Optional[str] = Query(default="")):
    """Search Hacker News using Algolia API."""
    if not q:
        return {"results": []}

    query_words = get_query_words(q)

    import httpx
    async with httpx.AsyncClient() as client:
        try:
            response = await client.get(
                "https://hn.algolia.com/api/v1/search",
                params={"query": q, "hitsPerPage": 10},
                timeout=10.0
            )
            data = response.json()

            results = []
            for hit in data.get("hits", []):
                title = hit.get("title", "")
                url = hit.get("url", "")
                points = hit.get("points", 0)
                num_comments = hit.get("num_comments", 0)
                story_id = hit.get("objectID", "")

                # Require at least one query word (4+ chars) in title
                if query_words and not title_matches_query(title, query_words):
                    continue

                story_url = f"https://news.ycombinator.com/item?id={story_id}"

                results.append({
                    "title": title,
                    "url": url if url else story_url,
                    "points": points,
                    "comments": num_comments,
                    "source": "hackernews"
                })

            return {"results": results}

        except httpx.RequestError as e:
            raise HTTPException(status_code=500, detail=f"Hacker News search failed: {str(e)}")


@app.get("/api/search/stackoverflow")
async def search_stackoverflow(q: Optional[str] = Query(default="")):
    """Search Stack Overflow using their API with intitle filter."""
    if not q:
        return {"results": []}

    query_words = get_query_words(q)

    import httpx
    async with httpx.AsyncClient() as client:
        try:
            response = await client.get(
                "https://api.stackexchange.com/2.3/search",
                params={"order": "desc", "sort": "relevance", "intitle": q, "site": "stackoverflow"},
                timeout=10.0
            )
            data = response.json()

            results = []
            for item in data.get("items", []):
                title = item.get("title", "")
                question_id = item.get("question_id", "")
                score = item.get("score", 0)
                view_count = item.get("view_count", 0)
                answer_count = item.get("answer_count", 0)
                link = item.get("link", "")

                # Require at least one query word (4+ chars) in title (extra safety check)
                if query_words and not title_matches_query(title, query_words):
                    continue

                results.append({
                    "title": title,
                    "url": link,
                    "score": score,
                    "answers": answer_count,
                    "views": view_count,
                    "source": "stackoverflow"
                })

            return {"results": results}

        except httpx.RequestError as e:
            raise HTTPException(status_code=500, detail=f"Stack Overflow search failed: {str(e)}")


@app.get("/api/wikipedia/summary")
async def get_wikipedia_summary(q: Optional[str] = Query(default="")):
    """Fetch Wikipedia summary for the query."""
    if not q:
        return {"found": False}

    import httpx
    async with httpx.AsyncClient() as client:
        try:
            response = await client.get(
                f"https://en.wikipedia.org/api/rest_v1/page/summary/{q}",
                params={"redirect": "1"},
                timeout=5.0
            )
            if response.status_code == 200:
                data = response.json()
                # Safely extract thumbnail - handle both dict and None cases
                thumbnail_data = data.get("thumbnail")
                thumbnail_url = ""
                if isinstance(thumbnail_data, dict):
                    thumbnail_url = thumbnail_data.get("source", "")
                elif isinstance(thumbnail_data, str):
                    thumbnail_url = thumbnail_data
                return {
                    "found": True,
                    "title": data.get("title", ""),
                    "extract": data.get("extract", ""),
                    "url": data.get("content_urls", {}).get("desktop", {}).get("page", ""),
                    "thumbnail": thumbnail_url,
                    "description": data.get("description", ""),
                    "originalimage": data.get("originalimage", {})
                }
            return {"found": False}
        except httpx.RequestError:
            return {"found": False}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
