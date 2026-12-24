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
// web_gamepad.c -- the browser's gamepads (WinQuake on SDL2 had none)
//
// Read from the Gamepad API, not through SDL: a gamepad plugged in before the page
// started, or replaced by the page, is there all the same.
//
// In game, button N of the standard mapping is the key AUX<N+1>, to be bound like any
// other. In the menus the buttons are arrows, Enter and Escape. The left stick moves and
// the right one looks. Start opens Quake's menu, on release and only if Select was not
// held with it: both together belong to the page.

#include <emscripten.h>
#include <emscripten/html5.h>
#include "quakedef.h"

#define PAD_BUTTONS		17
#define PAD_A			0
#define PAD_B			1
#define PAD_SELECT		8
#define PAD_START		9
#define PAD_UP			12
#define PAD_LEFT		14
#define PAD_AXES		4

#define REPEAT_DELAY	0.4
#define REPEAT_RATE		0.12

static cvar_t joy_enable = {"joy_enable", "1", true};
static cvar_t joy_deadzone = {"joy_deadzone", "0.15", true};
static cvar_t joy_yawspeed = {"joy_yawspeed", "240", true};		// degrees per second
static cvar_t joy_pitchspeed = {"joy_pitchspeed", "150", true};
static cvar_t joy_invert = {"joy_invert", "0", true};

extern int bind_grab;		// menu.c: the next key pressed is being bound

static float	axes[PAD_AXES];
static qboolean	held[PAD_BUTTONS];
static int		sent[PAD_BUTTONS];		// the key each held button was sent as, 0 if none
static double	repeat_at[PAD_BUTTONS];
static qboolean	start_with_select;

static float	touch_side, touch_forward;	// -1 to 1, until told otherwise

void IN_GamepadInit (void)
{
	Cvar_RegisterVariable (&joy_enable);
	Cvar_RegisterVariable (&joy_deadzone);
	Cvar_RegisterVariable (&joy_yawspeed);
	Cvar_RegisterVariable (&joy_pitchspeed);
	Cvar_RegisterVariable (&joy_invert);
}

// Every pad plugged in plays: buttons add up and the stick pushed furthest wins.
static void ReadPads (qboolean *down)
{
	EmscriptenGamepadEvent pad;
	int i, j, count;

	memset (axes, 0, sizeof(axes));
	memset (down, 0, PAD_BUTTONS * sizeof(*down));

	if (!joy_enable.value || emscripten_sample_gamepad_data () != EMSCRIPTEN_RESULT_SUCCESS)
		return;

	count = emscripten_get_num_gamepads ();
	for (i = 0 ; i < count ; i++)
	{
		if (emscripten_get_gamepad_status (i, &pad) != EMSCRIPTEN_RESULT_SUCCESS || !pad.connected)
			continue;
		for (j = 0 ; j < PAD_BUTTONS && j < pad.numButtons ; j++)
			if (pad.digitalButton[j] || pad.analogButton[j] > 0.5)
				down[j] = true;
		for (j = 0 ; j < PAD_AXES && j < pad.numAxes ; j++)
			if (fabs (pad.axis[j]) > fabs (axes[j]))
				axes[j] = pad.axis[j];
	}
}

static int MenuKey (int button)
{
	switch (button)
	{
	case PAD_A:
		return M_IsAskingToQuit () ? 'y' : K_ENTER;
	case PAD_B:
		return K_ESCAPE;
	case PAD_UP:
		return K_UPARROW;
	case PAD_UP+1:
		return K_DOWNARROW;
	case PAD_LEFT:
		return K_LEFTARROW;
	case PAD_LEFT+1:
		return K_RIGHTARROW;
	default:
		return 0;
	}
}

static int KeyFor (int button)
{
	if (key_dest == key_menu && !bind_grab)
		return MenuKey (button);
	if (key_dest == key_console || key_dest == key_message)
		return button == PAD_B ? K_ESCAPE : 0;
	if (cls.demoplayback)
		return button == PAD_A ? K_ESCAPE : 0;
	return K_AUX1 + button;
}

/*
===================
IN_GamepadCommands

Once per frame, before the commands run
===================
*/
void IN_GamepadCommands (void)
{
	qboolean down[PAD_BUTTONS];
	int i;

	ReadPads (down);

	if (key_dest == key_menu)
	{	// the left stick moves through the menus as the directional pad does
		down[PAD_UP] |= axes[1] < -0.5;
		down[PAD_UP+1] |= axes[1] > 0.5;
		down[PAD_LEFT] |= axes[0] < -0.5;
		down[PAD_LEFT+1] |= axes[0] > 0.5;
	}

	for (i = 0 ; i < PAD_BUTTONS ; i++)
	{
		if (i == PAD_START)
		{
			if (down[i] && down[PAD_SELECT])
				start_with_select = true;
			if (!down[i] && held[i])
			{
				if (!start_with_select)
				{
					Key_Event (K_ESCAPE, true);
					Key_Event (K_ESCAPE, false);
				}
				start_with_select = false;
			}
		}
		else if (down[i] && !held[i])
		{
			sent[i] = KeyFor (i);
			if (sent[i])
				Key_Event (sent[i], true);
			repeat_at[i] = realtime + REPEAT_DELAY;
		}
		else if (!down[i] && held[i])
		{
			if (sent[i])
				Key_Event (sent[i], false);
			sent[i] = 0;
		}
		else if (down[i] && i >= PAD_UP && key_dest == key_menu && sent[i] == MenuKey (i)
			&& realtime >= repeat_at[i])
		{
			Key_Event (sent[i], false);
			Key_Event (sent[i], true);
			repeat_at[i] = realtime + REPEAT_RATE;
		}
		held[i] = down[i];
	}
}

// From the edge of the dead zone to the end of the stick, 0 to 1 whatever the direction.
static void Stick (float x, float y, float *outx, float *outy)
{
	float dead = joy_deadzone.value;
	float length = sqrt (x*x + y*y);
	float scale;

	*outx = *outy = 0;
	if (dead < 0 || dead > 0.9)
		dead = 0.15;
	if (length <= dead)
		return;
	scale = ((length < 1 ? length : 1) - dead) / (1 - dead) / length;
	*outx = x * scale;
	*outy = y * scale;
}

// The page's own controls, on a touch screen: there is no stick to read, it says where it is.
EMSCRIPTEN_KEEPALIVE void web_move (float side, float forward)
{
	touch_side = side;
	touch_forward = forward;
}

static void ClampPitch (void)
{
	if (cl.viewangles[PITCH] > 80)
		cl.viewangles[PITCH] = 80;
	if (cl.viewangles[PITCH] < -70)
		cl.viewangles[PITCH] = -70;
}

// Turns the view by these degrees, right and down, as moving the mouse does.
EMSCRIPTEN_KEEPALIVE void web_look (float right, float down)
{
	if (!host_initialized || key_dest != key_game || cl.intermission)
		return;
	V_StopPitchDrift ();
	cl.viewangles[YAW] = anglemod (cl.viewangles[YAW] - right);
	cl.viewangles[PITCH] += down;
	ClampPitch ();
}

/*
===================
IN_GamepadMove

Adds the sticks to the player's movement
===================
*/
void IN_GamepadMove (usercmd_t *cmd)
{
	float x, y;

	if (key_dest != key_game)
		return;

	// All the way is a run, the same as the keyboard's
	Stick (axes[0], axes[1], &x, &y);
	cmd->sidemove += 400 * x;
	cmd->forwardmove -= 400 * y;
	cmd->sidemove += 400 * touch_side;
	cmd->forwardmove += 400 * touch_forward;

	Stick (axes[2], axes[3], &x, &y);
	if (!x && !y)
		return;
	if (joy_invert.value)
		y = -y;

	// Squared, for fine aim near the centre
	V_StopPitchDrift ();
	cl.viewangles[YAW] -= x * fabs (x) * joy_yawspeed.value * host_frametime;
	cl.viewangles[PITCH] += y * fabs (y) * joy_pitchspeed.value * host_frametime;
	ClampPitch ();
}
