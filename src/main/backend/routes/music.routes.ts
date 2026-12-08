import { Router } from 'express';

import { MusicController } from '../controllers/music.controller';

export const musicRouter = Router();

// Search endpoints
musicRouter.get('/search/suggestions', MusicController.searchSuggestions);
musicRouter.get('/search/summary', MusicController.searchSummary);
musicRouter.get('/search', MusicController.search);

// Discovery / Browse feeds
musicRouter.get('/browse', MusicController.getBrowse);
musicRouter.get('/home', MusicController.getHome);
musicRouter.get('/explore', MusicController.getExplore);
musicRouter.get('/charts', MusicController.getCharts);
musicRouter.get('/related', MusicController.getRelated);

// Entity detail endpoints
musicRouter.get('/credits', MusicController.getSongCredits);
musicRouter.get('/song/:id/credits', MusicController.getSongCredits);
musicRouter.get('/song/:id', MusicController.getSong);
musicRouter.get('/album/:id', MusicController.getAlbum);
musicRouter.get('/artist/items', MusicController.getArtistItems);
musicRouter.get('/artist-items', MusicController.getArtistItems);
musicRouter.get('/artist/portrait', MusicController.getArtistPortrait);
musicRouter.get('/artist-portrait', MusicController.getArtistPortrait);
musicRouter.get('/artist/:id', MusicController.getArtist);
musicRouter.get('/playlist/:id', MusicController.getPlaylist);

// Radio / Queue / Next continuation
musicRouter.get('/next', MusicController.getNext);
