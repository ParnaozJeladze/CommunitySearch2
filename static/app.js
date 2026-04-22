document.addEventListener('DOMContentLoaded', () => {
    const searchForm = document.getElementById('search-form');
    const searchInput = document.getElementById('search-input');
    const searchResultsContainer = document.getElementById('search-results-container');
    const resultsList = document.getElementById('results-list');
    const sourceCheckboxes = document.querySelectorAll('.source-toggle input[type="checkbox"]');
    const tabBtns = document.querySelectorAll('.tab-btn');

    let currentQuery = '';
    let lastSearchResults = {};
    let searchStartTime = 0;
    let totalResults = 0;

    // Search history management
    const SEARCH_HISTORY_KEY = 'communitySearch_history';
    const MAX_HISTORY = 10;

    function getSearchHistory() {
        try {
            return JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY)) || [];
        } catch {
            return [];
        }
    }

    function saveToHistory(query) {
        let history = getSearchHistory();
        // Remove if already exists
        history = history.filter(item => item !== query);
        // Add to front
        history.unshift(query);
        // Limit to 10
        history = history.slice(0, MAX_HISTORY);
        localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history));
    }

    function removeFromHistory(query) {
        let history = getSearchHistory();
        history = history.filter(item => item !== query);
        localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(history));
    }

    function clearHistory() {
        localStorage.removeItem(SEARCH_HISTORY_KEY);
    }

    // Create history dropdown
    function createHistoryDropdown() {
        const history = getSearchHistory();
        if (history.length === 0) return '';

        return `
            <div class="search-history-dropdown">
                <div class="history-header">
                    <span>Recent Searches</span>
                    <button class="clear-history" title="Clear all history">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>
                        </svg>
                    </button>
                </div>
                <div class="history-list">
                    ${history.map(item => `
                        <div class="history-item" data-query="${escapeHtml(item)}">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <circle cx="11" cy="11" r="8"/>
                                <path d="M21 21l-4.35-4.35"/>
                            </svg>
                            <span class="history-query">${escapeHtml(item)}</span>
                            <button class="remove-history" data-query="${escapeHtml(item)}" title="Remove">
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                    <path d="M18 6L6 18M6 6l12 12"/>
                                </svg>
                            </button>
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    }

    function showHistoryDropdown() {
        hideHistoryDropdown();
        const historyHtml = createHistoryDropdown();
        if (historyHtml) {
            searchInput.parentElement.insertAdjacentHTML('afterend', historyHtml);

            // Add click handlers
            document.querySelectorAll('.history-item').forEach(item => {
                item.addEventListener('click', (e) => {
                    if (!e.target.closest('.remove-history')) {
                        const query = item.dataset.query;
                        searchInput.value = query;
                        searchForm.dispatchEvent(new Event('submit'));
                    }
                });
            });

            document.querySelectorAll('.remove-history').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const query = btn.dataset.query;
                    removeFromHistory(query);
                    showHistoryDropdown();
                });
            });

            document.querySelector('.clear-history')?.addEventListener('click', () => {
                clearHistory();
                showHistoryDropdown();
            });
        }
    }

    function hideHistoryDropdown() {
        document.querySelector('.search-history-dropdown')?.remove();
    }

    // Source configuration
    const sources = {
        web: {
            endpoint: '/api/search/web',
            label: 'Web',
            badgeClass: 'source-badge-web'
        },
        reddit: {
            endpoint: '/api/search/reddit',
            label: 'Reddit',
            badgeClass: 'source-badge-reddit'
        },
        hackernews: {
            endpoint: '/api/search/hackernews',
            label: 'Hacker News',
            badgeClass: 'source-badge-hn'
        },
        stackoverflow: {
            endpoint: '/api/search/stackoverflow',
            label: 'Stack Overflow',
            badgeClass: 'source-badge-so'
        }
    };

    // Handle search form submission
    searchForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const query = searchInput.value.trim();

        if (!query) return;

        hideHistoryDropdown();
        currentQuery = query;
        saveToHistory(query);
        performSearch(query);
    });

    // Show history on focus
    searchInput.addEventListener('focus', () => {
        if (!searchInput.value && !document.querySelector('.search-history-dropdown')) {
            showHistoryDropdown();
        }
    });

    // Hide history on blur (with delay to allow clicking)
    searchInput.addEventListener('blur', () => {
        setTimeout(() => hideHistoryDropdown(), 200);
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
        // Press / to focus search bar (when not in input)
        if (e.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
            e.preventDefault();
            searchInput.focus();
        }
        // Press Escape to clear search
        if (e.key === 'Escape' && document.activeElement === searchInput) {
            searchInput.value = '';
            hideHistoryDropdown();
        }
    });

    // Handle source toggle changes
    sourceCheckboxes.forEach(checkbox => {
        checkbox.addEventListener('change', () => {
            if (currentQuery && currentTab === 'search' && searchResultsContainer.classList.contains('active')) {
                renderResults();
            }
        });
    });


    async function performSearch(query) {
        searchStartTime = performance.now();

        // Switch to results mode - hide logo, compact layout
        const logoSection = document.getElementById('logo-section');
        const tabSwitcher = document.getElementById('tab-switcher');
        const contentWithPanel = document.querySelector('.content-with-panel');
        const browserContent = document.querySelector('.browser-content');
        if (logoSection) logoSection.classList.add('hidden');
        if (tabSwitcher) tabSwitcher.classList.add('hidden');
        if (contentWithPanel) contentWithPanel.classList.add('results-mode');
        if (browserContent) browserContent.classList.add('results-mode');

        // Show results container and loading state
        searchResultsContainer.classList.add('active');
        resultsList.innerHTML = createLoadingHTML();

        // Get enabled sources
        const enabledSources = getEnabledSources();

        if (enabledSources.length === 0) {
            resultsList.innerHTML = '<div class="no-results">Select at least one source to search</div>';
            return;
        }

        // Step 1: Search Wikipedia to find the correct page title
        const wikiSearchData = await fetch(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&origin=*`)
            .then(r => r.json())
            .then(data => {
                console.log('Wikipedia search results:', data);
                const searchResults = data.query?.search || [];
                if (searchResults.length > 0) {
                    return searchResults[0].title;
                }
                return null;
            })
            .catch(err => {
                console.error('Wikipedia search error:', err);
                return null;
            });

        let wikipediaSummary = null;
        let images = [];

        if (wikiSearchData) {
            // Step 2: Fetch Wikipedia summary and images using the found title
            const encodedTitle = encodeURIComponent(wikiSearchData);

            const [summaryData, pageImagesData, galleryImages] = await Promise.all([
                fetch(`/api/wikipedia/summary?q=${encodeURIComponent(wikiSearchData)}`)
                    .then(r => r.json())
                    .then(data => {
                        console.log('Wikipedia summary response:', data);
                        if (data && data.found) {
                            // Handle thumbnail in various formats
                            if (data.thumbnail) {
                                if (typeof data.thumbnail === 'string' && data.thumbnail.startsWith('http')) {
                                    return data;
                                } else if (typeof data.thumbnail === 'object' && data.thumbnail.source) {
                                    data.thumbnail = data.thumbnail.source;
                                    return data;
                                }
                            }
                            if (data.originalimage?.source) {
                                data.thumbnail = data.originalimage.source;
                            }
                            return data;
                        }
                        return null;
                    })
                    .catch(err => {
                        console.error('Wikipedia summary error:', err);
                        return null;
                    }),
                // Fetch main image from Wikipedia pageimages API
                fetch(`https://en.wikipedia.org/w/api.php?action=query&titles=${encodedTitle}&prop=pageimages&piprop=original|thumbnail&pthreshold=low&format=json&origin=*`)
                    .then(r => r.json())
                    .then(data => {
                        console.log('Wikipedia pageimages response:', data);
                        const pages = data.query?.pages || {};
                        const pageId = Object.keys(pages)[0];
                        if (pageId && pageId !== '-1') {
                            const page = pages[pageId];
                            const imgs = [];
                            // Add main image
                            if (page.original?.source) {
                                imgs.push({ url: page.original.source, title: page.title });
                            } else if (page.thumbnail?.source) {
                                imgs.push({ url: page.thumbnail.source, title: page.title });
                            }
                            return imgs;
                        }
                        return [];
                    })
                    .catch(err => {
                        console.error('Wikipedia pageimages error:', err);
                        return [];
                    }),
                // Fetch additional images from Wikipedia gallery API
                fetch(`https://en.wikipedia.org/w/api.php?action=query&titles=${encodedTitle}&prop=images&format=json&origin=*`)
                    .then(r => r.json())
                    .then(data => {
                        console.log('Wikipedia images list response:', data);
                        const pages = data.query?.pages || {};
                        const pageId = Object.keys(pages)[0];
                        if (pageId && pageId !== '-1') {
                            const page = pages[pageId];
                            const imageList = page.images || [];
                            // Filter for image files and get URLs via imageinfo
                            const imageTitles = imageList
                                .filter(img => img.title && (img.title.endsWith('.jpg') || img.title.endsWith('.png') || img.title.endsWith('.jpeg')))
                                .slice(0, 10)
                                .map(img => img.title);

                            if (imageTitles.length > 0) {
                                // Fetch image URLs for the first few images
                                return fetch(`https://en.wikipedia.org/w/api.php?action=query&titles=${imageTitles.map(encodeURIComponent).join('|')}&prop=imageinfo&iiprop=url&format=json&origin=*`)
                                    .then(r => r.json())
                                    .then(imgData => {
                                        const imgPages = imgData.query?.pages || {};
                                        const urls = [];
                                        Object.values(imgPages).forEach(imgPage => {
                                            if (imgPage.imageinfo && imgPage.imageinfo[0]?.url) {
                                                urls.push({
                                                    url: imgPage.imageinfo[0].url,
                                                    title: imgPage.title
                                                });
                                            }
                                        });
                                        return urls;
                                    })
                                    .catch(() => []);
                            }
                            return [];
                        }
                        return [];
                    })
                    .catch(err => {
                        console.error('Wikipedia gallery error:', err);
                        return [];
                    })
            ]);

            wikipediaSummary = summaryData;
            // Combine main images with gallery images, limit to 6
            const allImages = [...pageImagesData];
            for (const img of galleryImages) {
                if (allImages.length >= 6) break;
                if (!allImages.find(i => i.url === img.url)) {
                    allImages.push(img);
                }
            }
            images = allImages;
        }

        console.log('Processed Wikipedia data:', wikipediaSummary);
        console.log('Processed Images:', images);

        // Fetch results from all enabled sources
        const fetchPromises = enabledSources.map(source =>
            fetch(`${sources[source].endpoint}?q=${encodeURIComponent(query)}`)
                .then(r => r.json())
                .then(data => ({ source, data }))
                .catch(err => ({ source, error: err }))
        );

        const results = await Promise.all(fetchPromises);

        // Store results
        results.forEach(result => {
            if (result.data && result.data.results) {
                lastSearchResults[result.source] = result.data.results;
            } else {
                lastSearchResults[result.source] = [];
            }
        });

        // Calculate stats
        const searchEndTime = performance.now();
        const searchDuration = ((searchEndTime - searchStartTime) / 1000).toFixed(2);
        totalResults = Object.values(lastSearchResults).reduce((sum, arr) => sum + arr.length, 0);

        // Render image strip
        renderImageStrip(images);

        // Render all results with Wikipedia summary
        renderResults(wikipediaSummary, searchDuration);

        // Smooth scroll to results
        setTimeout(() => {
            searchResultsContainer.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 100);
    }

    function getEnabledSources() {
        const enabled = [];
        sourceCheckboxes.forEach(checkbox => {
            if (checkbox.checked) {
                enabled.push(checkbox.dataset.source);
            }
        });
        return enabled;
    }

    function renderImageStrip(images) {
        const container = document.getElementById('image-strip-container');
        console.log('renderImageStrip called with:', images);
        if (!images || images.length === 0) {
            console.log('No images to render, hiding container');
            container.classList.add('hidden');
            return;
        }
        console.log('Rendering', images.length, 'images');

        container.innerHTML = `
            <div class="image-strip-header">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                    <circle cx="8.5" cy="8.5" r="1.5"/>
                    <polyline points="21 15 16 10 5 21"/>
                </svg>
                <span>Images for "${escapeHtml(currentQuery)}"</span>
            </div>
            <div class="image-strip">
                ${images.map(img => `
                    <div class="image-strip-item">
                        <a href="${escapeHtml(img.url)}" target="_blank">
                            <img src="${escapeHtml(img.url)}" alt="${escapeHtml(img.title)}" loading="lazy">
                        </a>
                    </div>
                `).join('')}
            </div>
        `;
        container.classList.remove('hidden');
    }

    function renderResults(wikipediaSummary = null, searchDuration = '0.00') {
        const enabledSources = getEnabledSources();
        const allResults = [];

        // Collect results from enabled sources
        enabledSources.forEach(source => {
            const results = lastSearchResults[source] || [];
            results.forEach(result => {
                allResults.push({ ...result, source });
            });
        });

        // Show knowledge panel if Wikipedia has thumbnail (famous people/places/things)
        const knowledgePanel = document.getElementById('knowledge-panel');
        console.log('Knowledge panel check - wikipediaSummary:', wikipediaSummary);
        console.log('Knowledge panel check - thumbnail:', wikipediaSummary?.thumbnail);
        if (wikipediaSummary && wikipediaSummary.thumbnail) {
            console.log('Showing knowledge panel');
            knowledgePanel.innerHTML = renderKnowledgePanel(wikipediaSummary);
            knowledgePanel.classList.remove('hidden');
        } else {
            console.log('Hiding knowledge panel - no thumbnail');
            knowledgePanel.classList.add('hidden');
        }

        // Render Wikipedia summary if available
        let html = '';
        if (wikipediaSummary) {
            const hasThumbnail = wikipediaSummary.thumbnail;
            const wikiFavicon = 'https://www.google.com/s2/favicons?domain=en.wikipedia.org&sz=32';
            html += `
                <div class="wikipedia-card${hasThumbnail ? ' has-thumbnail' : ''}">
                    ${hasThumbnail ? `
                        <div class="wikipedia-thumbnail">
                            <img src="${escapeHtml(wikipediaSummary.thumbnail)}" alt="${escapeHtml(wikipediaSummary.title)}">
                        </div>
                    ` : ''}
                    <div class="wikipedia-content">
                        <div class="wikipedia-header">
                            <img src="${wikiFavicon}" alt="" class="result-favicon">
                            <span class="wikipedia-title">${escapeHtml(wikipediaSummary.title)}</span>
                            <span class="source-badge" data-source="wikipedia">Wikipedia</span>
                        </div>
                        <p class="wikipedia-extract">${escapeHtml(wikipediaSummary.extract)}</p>
                        <a href="${escapeHtml(wikipediaSummary.url)}" target="_blank" class="wikipedia-link">Read more on Wikipedia</a>
                    </div>
                </div>
            `;
        }

        // Add result count and search time
        html += `
            <div class="search-stats">
                Found <strong>${totalResults}</strong> results in <strong>${searchDuration}s</strong>
            </div>
        `;

        if (allResults.length === 0 && !wikipediaSummary) {
            resultsList.innerHTML = '<div class="no-results">No results found. Try a different search term or enable more sources.</div>';
            return;
        }

        // Group results by source for organized display
        const groupedResults = {};
        enabledSources.forEach(source => {
            groupedResults[source] = lastSearchResults[source] || [];
        });

        // Render grouped results
        enabledSources.forEach(source => {
            const sourceResults = groupedResults[source];
            if (sourceResults.length > 0) {
                html += `
                    <div class="results-section">
                        <div class="section-header">
                            <span class="source-badge" data-source="${source}">${sources[source].label}</span>
                            <span class="section-title">${sourceResults.length} results</span>
                        </div>
                        <div class="results-list">
                            ${sourceResults.map(result => renderResultCard(result, source)).join('')}
                        </div>
                    </div>
                `;
            }
        });

        if (html === '' && !wikipediaSummary) {
            html = '<div class="no-results">No results found for the selected sources.</div>';
        }

        resultsList.innerHTML = html;
    }

    function getFaviconUrl(url) {
        try {
            const urlObj = new URL(url);
            const domain = urlObj.hostname;
            return `https://www.google.com/s2/favicons?domain=${domain}&sz=32`;
        } catch {
            return '';
        }
    }

    function renderResultCard(result, source) {
        const sourceConfig = sources[source];
        const faviconUrl = getFaviconUrl(result.url);

        // Common card structure
        let statsHtml = '';

        if (source === 'reddit') {
            statsHtml = `
                <div class="result-stats">
                    <span class="stat-item">r/${escapeHtml(result.subreddit)}</span>
                    <span class="stat-item"><span class="stat-value">${formatScore(result.score)}</span> points</span>
                </div>
            `;
        } else if (source === 'hackernews') {
            statsHtml = `
                <div class="result-stats">
                    <span class="stat-item"><span class="stat-value">${formatScore(result.points)}</span> points</span>
                    <span class="stat-item"><span class="stat-value">${result.comments}</span> comments</span>
                </div>
            `;
        } else if (source === 'stackoverflow') {
            statsHtml = `
                <div class="result-stats">
                    <span class="stat-item"><span class="stat-value">${result.score}</span> votes</span>
                    <span class="stat-item"><span class="stat-value">${result.answers}</span> answers</span>
                    <span class="stat-item"><span class="stat-value">${formatScore(result.views)}</span> views</span>
                </div>
            `;
        }

        // Simple borderless card with favicon only - no big thumbnails
        return `
            <div class="result-card" onclick="window.open('${escapeHtml(result.url)}', '_blank')">
                <div class="result-header">
                    <img src="${escapeHtml(faviconUrl)}" alt="" class="result-favicon" onerror="this.style.display='none'">
                    <span class="source-badge" data-source="${source}">${sourceConfig.label}</span>
                    <span class="result-title">${escapeHtml(result.title)}</span>
                </div>
                <div class="result-url">${escapeHtml(result.url)}</div>
                ${result.description ? `<div class="result-description">${escapeHtml(result.description)}</div>` : ''}
                ${result.snippet ? `<div class="result-description">${escapeHtml(result.snippet)}</div>` : ''}
                ${statsHtml}
            </div>
        `;
    }

    function renderKnowledgePanel(wikipediaSummary) {
        // Extract key facts from Wikipedia data if available
        const facts = [];

        // Try to extract some basic facts
        if (wikipediaSummary.description) {
            facts.push(`<div class="knowledge-fact"><span class="knowledge-fact-label">Description</span><span class="knowledge-fact-value">${escapeHtml(wikipediaSummary.description)}</span></div>`);
        }

        const factsHtml = facts.length > 0 ? `<div class="knowledge-panel-facts">${facts.join('')}</div>` : '';

        return `
            <div class="knowledge-panel-image">
                <img src="${escapeHtml(wikipediaSummary.thumbnail)}" alt="${escapeHtml(wikipediaSummary.title)}">
            </div>
            <h2 class="knowledge-panel-title">${escapeHtml(wikipediaSummary.title)}</h2>
            <p class="knowledge-panel-description">${escapeHtml(wikipediaSummary.extract)}</p>
            ${factsHtml}
            <a href="${escapeHtml(wikipediaSummary.url)}" target="_blank" class="knowledge-panel-link">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/>
                    <polyline points="15 3 21 3 21 9"/>
                    <line x1="10" y1="14" x2="21" y2="3"/>
                </svg>
                Read on Wikipedia
            </a>
        `;
    }

    function createLoadingHTML() {
        return `
            <div class="loading">
                <div class="loading-wrapper">
                    <span>Searching</span>
                    <div class="loading-dots">
                        <span></span>
                        <span></span>
                        <span></span>
                    </div>
                </div>
            </div>
        `;
    }

    function escapeHtml(text) {
        if (!text) return '';
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    function formatScore(score) {
        if (score === undefined || score === null) return '0';
        if (score >= 1000000) {
            return (score / 1000000).toFixed(1) + 'M';
        } else if (score >= 1000) {
            return (score / 1000).toFixed(1) + 'k';
        }
        return score.toString();
    }
});
