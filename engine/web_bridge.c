/*
Copyright (C) 2026 wasm-gaming contributors

This program is free software; you can redistribute it and/or
modify it under the terms of the GNU General Public License
as published by the Free Software Foundation; either version 2
of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.

See the GNU General Public License for more details.
*/
// web_bridge.c -- what the page can ask of the engine, and what it is told
//
// Compiled into Quake by scripts/build.sh. The page calls the web_* functions; the
// engine calls these optional hooks on Module:
//
//   onPersist()        files under /qwasm changed (a saved game, config.cfg)
//   onQuit()           the player left through Quake's own menu
//   onFatal(message)   Sys_Error: the engine has stopped

#include <emscripten.h>
#include <emscripten/html5.h>
#include <SDL.h>
#include "quakedef.h"

void Host_WriteConfiguration (void);	// host.c

static int is_paused;
static int uses_mouse = true;

// While paused nothing draws: what changes the picture has to ask for it.
static void Redraw (void)
{
	if (is_paused)
		SCR_UpdateScreen ();
}

void wasm_sync_fs (void)
{
	EM_ASM (
		if (typeof Module['onPersist'] === 'function')
			Module['onPersist'] ();
	);
}

void wasm_notify_quit (void)
{
	EM_ASM (
		if (typeof Module['onQuit'] === 'function')
			Module['onQuit'] ();
	);
}

void wasm_notify_fatal (char *message)
{
	EM_ASM ({
		if (typeof Module['onFatal'] === 'function')
			Module['onFatal'] (UTF8ToString ($0));
	}, message);
}

/*
Runs console text. Deferred, it runs at the start of the next frame, as if typed. Immediate,
it runs before returning, which also works while paused: only for commands that do not
change the level, such as "save".
*/
EMSCRIPTEN_KEEPALIVE int web_command (char *text, int immediate)
{
	if (!host_initialized || strlen (text) > 1000)
		return 0;

	if (immediate)
		Cmd_ExecuteString (text, src_command);
	else
	{
		Cbuf_AddText (text);
		Cbuf_AddText ("\n");
	}
	return 1;
}

EMSCRIPTEN_KEEPALIVE int web_set_cvar (char *name, char *value)
{
	if (!host_initialized || !Cvar_FindVar (name))
		return 0;
	Cvar_Set (name, value);
	Redraw ();
	return 1;
}

// The value as text, or null when there is no such variable.
EMSCRIPTEN_KEEPALIVE char *web_get_cvar (char *name)
{
	cvar_t *var = Cvar_FindVar (name);
	return var ? var->string : NULL;
}

// Writes config.cfg now (upstream only does it on exit, and a page never exits).
EMSCRIPTEN_KEEPALIVE void web_write_config (void)
{
	if (host_initialized)
		Host_WriteConfiguration ();
}

/*
Stops the frames and the sound. Keys held at that moment are let go: their release would
never reach a stopped engine.
*/
EMSCRIPTEN_KEEPALIVE void web_pause (int paused)
{
	extern qboolean keydown[256];		// keys.c
	int key;

	if (!host_initialized || paused == is_paused)
		return;
	is_paused = paused;

	if (paused)
	{
		for (key = 0 ; key < 256 ; key++)
			if (keydown[key])
				Key_Event (key, false);
		SDL_SetRelativeMouseMode (SDL_FALSE);	// or SDL captures the mouse on the next click
		SDL_PauseAudio (1);
		emscripten_pause_main_loop ();
	}
	else
	{
		SDL_FlushEvents (SDL_KEYDOWN, SDL_MOUSEWHEEL);
		SDL_SetRelativeMouseMode (uses_mouse ? SDL_TRUE : SDL_FALSE);
		SDL_PauseAudio (0);
		emscripten_resume_main_loop ();
	}
}

// Whether to ask the browser for the mouse, which by touch would only get in the way.
EMSCRIPTEN_KEEPALIVE void web_use_mouse (int yes)
{
	if (!host_initialized || yes == uses_mouse)
		return;
	uses_mouse = yes;
	if (!is_paused)
		SDL_SetRelativeMouseMode (yes ? SDL_TRUE : SDL_FALSE);
}

#define STATUS_IN_GAME	1	// a level is running and the player is in it
#define STATUS_IN_MENU	2	// Quake's own menu is open
#define STATUS_CONSOLE	4	// the console is open
#define STATUS_DEMO	8	// a recorded demo is playing
#define STATUS_ENDED	16	// intermission or finale: Quake refuses to save
#define STATUS_DEAD	32	// the player is dead: Quake refuses to save

EMSCRIPTEN_KEEPALIVE int web_status (void)
{
	int status = 0;

	if (!host_initialized)
		return 0;
	if (sv.active && cls.state == ca_connected && cls.signon == SIGNONS && !cls.demoplayback)
		status |= STATUS_IN_GAME;
	if (key_dest == key_menu)
		status |= STATUS_IN_MENU;
	if (key_dest == key_console)
		status |= STATUS_CONSOLE;
	if (cls.demoplayback)
		status |= STATUS_DEMO;
	if (cl.intermission)
		status |= STATUS_ENDED;
	if ((status & STATUS_IN_GAME) && cl.stats[STAT_HEALTH] <= 0)
		status |= STATUS_DEAD;
	return status;
}

// Draws now, for a picture of the game: without the console's last lines ("Saving game
// to..."), which stay on for the player. What a page reads from the canvas is only there
// until the browser shows it.
extern float con_times[4]; // console.c, NUM_CON_TIMES

EMSCRIPTEN_KEEPALIVE void web_redraw (void)
{
	float shown[4];

	if (!host_initialized)
		return;
	memcpy (shown, con_times, sizeof(shown));
	memset (con_times, 0, sizeof(shown));
	SCR_UpdateScreen ();
	memcpy (con_times, shown, sizeof(shown));
}

// The size of the picture, kept within what the renderer takes: read it back from the canvas.
EMSCRIPTEN_KEEPALIVE void web_set_size (int width, int height)
{
	if (!host_initialized)
		return;
	VID_SetSize (width, height);
	Redraw ();
}

// The end: no frames, no sound, and the page's keyboard and mouse let go of.
EMSCRIPTEN_KEEPALIVE void web_close (void)
{
	if (!host_initialized)
		return;
	web_pause (1);
	EM_ASM (	// SDL only disconnects it: a callback on its way would find its memory freed
		var audio = Module['SDL2'] && Module['SDL2'].audio;
		if (audio && audio.scriptProcessorNode)
			audio.scriptProcessorNode.onaudioprocess = null;
	);
	S_Shutdown ();
	emscripten_cancel_main_loop ();
	emscripten_html5_remove_all_event_listeners ();
	host_initialized = false;
}

// Out of Quake's menu and console, to the game: before starting or loading one from the page.
EMSCRIPTEN_KEEPALIVE void web_play (void)
{
	key_dest = key_game;
}

/*
Draws the first frame now instead of when the browser asks for one. Quake reads its
configuration in it: afterwards the variables are the player's.
*/
EMSCRIPTEN_KEEPALIVE void web_first_frame (void)
{
	if (host_initialized)
		Host_Frame (0.1);
}
