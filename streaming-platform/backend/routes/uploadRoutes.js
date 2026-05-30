
/*version corregida con validaciones y control de duplicados en relaciones*/
/*
const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const pool = require('../config/db');
const { authMiddleware, adminMiddleware } = require('../middleware/authMiddleware');
const { nextId } = require('../utils/ids');

const BASE_MEDIA = process.env.BASE_MEDIA_PATH || path.join(__dirname, '..', 'media');

const moviesDir = path.join(BASE_MEDIA, 'peliculas');
const seriesDir = path.join(BASE_MEDIA, 'series');

if (!fs.existsSync(moviesDir)) {
  fs.mkdirSync(moviesDir, { recursive: true });
}

if (!fs.existsSync(seriesDir)) {
  fs.mkdirSync(seriesDir, { recursive: true });
}

async function getOrCreateParticipante(client, nombre, paisOrigen = null, fechaNacimiento = null) {
  const existente = await client.query(
    `
      SELECT id_participante
      FROM participante
      WHERE LOWER(TRIM(nombre_participante)) = LOWER(TRIM($1))
      LIMIT 1
    `,
    [nombre]
  );

  if (existente.rows.length) {
    return existente.rows[0].id_participante;
  }

  const idParticipante = await nextId(client, 'participante', 'id_participante');

  await client.query(
    `
      INSERT INTO participante (
        id_participante,
        nombre_participante,
        pais_origen,
        fecha_nacimiento
      ) VALUES ($1, $2, $3, $4)
    `,
    [idParticipante, nombre, paisOrigen, fechaNacimiento]
  );

  return idParticipante;
}

async function insertParticipantePeliculaIfNotExists(client, idParticipante, idPelicula, rol) {
  const existe = await client.query(
    `
      SELECT 1
      FROM participante_pelicula
      WHERE id_participante = $1
        AND id_pelicula = $2
        AND COALESCE(LOWER(rol), '') = COALESCE(LOWER($3), '')
      LIMIT 1
    `,
    [idParticipante, idPelicula, rol || null]
  );

  if (!existe.rows.length) {
    await client.query(
      `
        INSERT INTO participante_pelicula (id_participante, id_pelicula, rol)
        VALUES ($1, $2, $3)
      `,
      [idParticipante, idPelicula, rol || null]
    );
  }
}

async function insertParticipanteEpisodioIfNotExists(client, idParticipante, idEpisodio, rol) {
  const existe = await client.query(
    `
      SELECT 1
      FROM participante_episodio
      WHERE id_participante = $1
        AND id_episodio = $2
        AND COALESCE(LOWER(rol), '') = COALESCE(LOWER($3), '')
      LIMIT 1
    `,
    [idParticipante, idEpisodio, rol || null]
  );

  if (!existe.rows.length) {
    await client.query(
      `
        INSERT INTO participante_episodio (id_participante, id_episodio, rol)
        VALUES ($1, $2, $3)
      `,
      [idParticipante, idEpisodio, rol || null]
    );
  }
}

const storageMovies = multer.diskStorage({
  destination: (req, file, cb) => {
    try {
      const { titulo, anio } = req.body;
      const folderName = anio ? `${titulo} (${anio})` : titulo;
      const dest = path.join(moviesDir, folderName);
      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    cb(null, file.originalname);
  },
});

const uploadMovie = multer({
  storage: storageMovies,
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.mp4') {
      return cb(new Error('Solo se permiten archivos .mp4'));
    }
    cb(null, true);
  },
});

const storageSeries = multer.diskStorage({
  destination: (req, file, cb) => {
    try {
      const { serie_titulo, numero_temporada, serie_id } = req.body;

      const fallbackSerieFolder =
        serie_titulo && serie_titulo.trim()
          ? serie_titulo.trim()
          : `serie_${serie_id || 'sin_id'}`;

      const seasonFolder = `Season ${numero_temporada || 1}`;
      const dest = path.join(seriesDir, fallbackSerieFolder, seasonFolder);

      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    cb(null, file.originalname);
  },
});

const uploadSeries = multer({
  storage: storageSeries,
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.mp4') {
      return cb(new Error('Solo se permiten archivos .mp4'));
    }
    cb(null, true);
  },
});

router.post(
  '/upload-movie',
  authMiddleware,
  adminMiddleware,
  uploadMovie.single('file'),
  async (req, res) => {
    const client = await pool.connect();

    try {
      const {
        titulo,
        anio,
        sinopsis,
        duracion_minutos,
        clasificacion,
        idioma,
        distribuidor_id,
        distribuidor_nuevo,
        generos_ids,
        genero_principal_id,
        participantes_text
      } = req.body;

      if (!req.file) {
        return res.status(400).json({ message: 'Archivo de video requerido' });
      }

      if (!titulo || !titulo.trim()) {
        return res.status(400).json({ message: 'Título requerido' });
      }

      await client.query('BEGIN');

      let idDistribuidor = null;

      if (distribuidor_id) {
        idDistribuidor = parseInt(distribuidor_id, 10);
      } else if (distribuidor_nuevo && distribuidor_nuevo.trim()) {
        const distribuidorExistente = await client.query(
          `
            SELECT id_distribuidor
            FROM distribuidor
            WHERE LOWER(TRIM(nombre)) = LOWER(TRIM($1))
            LIMIT 1
          `,
          [distribuidor_nuevo.trim()]
        );

        if (distribuidorExistente.rows.length) {
          idDistribuidor = distribuidorExistente.rows[0].id_distribuidor;
        } else {
          idDistribuidor = await nextId(client, 'distribuidor', 'id_distribuidor');

          await client.query(
            `
              INSERT INTO distribuidor (id_distribuidor, nombre)
              VALUES ($1, $2)
            `,
            [idDistribuidor, distribuidor_nuevo.trim()]
          );
        }
      }

      const idPelicula = await nextId(client, 'pelicula', 'id_pelicula');
      const relPath = path.relative(process.cwd(), req.file.path);

      await client.query(
        `
          INSERT INTO pelicula (
            id_pelicula,
            id_distribuidor,
            titulo,
            sinopsis,
            anio_estreno,
            duracion_minutos,
            clasificacion_edad,
            idioma_original,
            url_video
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `,
        [
          idPelicula,
          idDistribuidor,
          titulo.trim(),
          sinopsis || null,
          anio ? parseInt(anio, 10) : null,
          duracion_minutos ? parseInt(duracion_minutos, 10) : null,
          clasificacion || null,
          idioma || null,
          relPath,
        ]
      );

      if (generos_ids) {
        const idsArray = Array.isArray(generos_ids)
          ? generos_ids
          : generos_ids.split(',').map(s => s.trim()).filter(Boolean);

        for (const gid of idsArray) {
          const idGenero = parseInt(gid, 10);
          const esPrincipal =
            genero_principal_id &&
            parseInt(genero_principal_id, 10) === idGenero;

          const existeRelacion = await client.query(
            `
              SELECT 1
              FROM pelicula_genero
              WHERE id_pelicula = $1
                AND id_genero = $2
              LIMIT 1
            `,
            [idPelicula, idGenero]
          );

          if (!existeRelacion.rows.length) {
            await client.query(
              `
                INSERT INTO pelicula_genero (id_pelicula, id_genero, genero_principal)
                VALUES ($1, $2, $3)
              `,
              [idPelicula, idGenero, esPrincipal ? 'PRINCIPAL' : 'SECUNDARIO']
            );
          }
        }
      }

      if (participantes_text) {
        const lineas = participantes_text
          .split('\n')
          .map(l => l.trim())
          .filter(Boolean);

        for (const linea of lineas) {
          const partes = linea.split('|').map(s => s.trim());

          const nombre = partes[0] || null;
          const rol = partes[1] || null;
          const paisOrigen = partes[2] || null;
          const fechaNacimiento = partes[3] || null;

          if (!nombre) continue;

          const idParticipante = await getOrCreateParticipante(
            client,
            nombre,
            paisOrigen,
            fechaNacimiento
          );

          await insertParticipantePeliculaIfNotExists(
            client,
            idParticipante,
            idPelicula,
            rol
          );
        }
      }

      await client.query('COMMIT');

      return res.status(201).json({
        message: 'Película subida y registrada correctamente',
        id_pelicula: idPelicula,
        url_video: relPath,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error upload-movie:', err);
      return res.status(500).json({
        message: 'Error subiendo película',
        error: err.message,
      });
    } finally {
      client.release();
    }
  }
);

router.post(
  '/upload-series-episode',
  authMiddleware,
  adminMiddleware,
  uploadSeries.single('file'),
  async (req, res) => {
    const client = await pool.connect();

    try {
      const {
        serie_id,
        serie_titulo,
        serie_sinopsis,
        serie_anio_inicio,
        serie_numero_temporadas,
        serie_clasificacion,
        serie_estado,
        distribuidor_id,
        distribuidor_nuevo,
        numero_temporada,
        anio_lanzamiento_temp,
        episodio_titulo,
        numero_episodio,
        duracion_minutos,
        episodio_sinopsis,
        generos_ids,
        genero_principal_id,
        participantes_text
      } = req.body;

      if (!req.file) {
        return res.status(400).json({ message: 'Archivo de video requerido' });
      }

      if (!episodio_titulo || !episodio_titulo.trim()) {
        return res.status(400).json({ message: 'Título del episodio requerido' });
      }

      await client.query('BEGIN');

      let idDistribuidor = null;

      if (distribuidor_id) {
        idDistribuidor = parseInt(distribuidor_id, 10);
      } else if (distribuidor_nuevo && distribuidor_nuevo.trim()) {
        const distribuidorExistente = await client.query(
          `
            SELECT id_distribuidor
            FROM distribuidor
            WHERE LOWER(TRIM(nombre)) = LOWER(TRIM($1))
            LIMIT 1
          `,
          [distribuidor_nuevo.trim()]
        );

        if (distribuidorExistente.rows.length) {
          idDistribuidor = distribuidorExistente.rows[0].id_distribuidor;
        } else {
          idDistribuidor = await nextId(client, 'distribuidor', 'id_distribuidor');

          await client.query(
            `
              INSERT INTO distribuidor (id_distribuidor, nombre)
              VALUES ($1, $2)
            `,
            [idDistribuidor, distribuidor_nuevo.trim()]
          );
        }
      }

      let idSerie = null;
      let tituloSerie = null;

      if (serie_id) {
        idSerie = parseInt(serie_id, 10);

        const serieExistente = await client.query(
          `
            SELECT id_serie, titulo
            FROM serie
            WHERE id_serie = $1
            LIMIT 1
          `,
          [idSerie]
        );

        if (!serieExistente.rows.length) {
          throw new Error('La serie seleccionada no existe');
        }

        tituloSerie = serieExistente.rows[0].titulo;
      } else {
        if (!serie_titulo || !serie_titulo.trim()) {
          throw new Error('Debe indicar una serie existente o el título de una nueva');
        }

        const serieExistentePorNombre = await client.query(
          `
            SELECT id_serie, titulo
            FROM serie
            WHERE LOWER(TRIM(titulo)) = LOWER(TRIM($1))
            LIMIT 1
          `,
          [serie_titulo.trim()]
        );

        if (serieExistentePorNombre.rows.length) {
          idSerie = serieExistentePorNombre.rows[0].id_serie;
          tituloSerie = serieExistentePorNombre.rows[0].titulo;
        } else {
          idSerie = await nextId(client, 'serie', 'id_serie');
          tituloSerie = serie_titulo.trim();

          await client.query(
            `
              INSERT INTO serie (
                id_serie,
                id_distribuidor,
                titulo,
                sinopsis,
                anio_inicio_emision,
                numero_temporadas,
                clasificacion_edad,
                estado_serie
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            `,
            [
              idSerie,
              idDistribuidor,
              tituloSerie,
              serie_sinopsis || null,
              serie_anio_inicio ? parseInt(serie_anio_inicio, 10) : null,
              serie_numero_temporadas ? parseInt(serie_numero_temporadas, 10) : 1,
              serie_clasificacion || null,
              serie_estado || 'EN_EMISION',
            ]
          );
        }
      }

      const numTemp = numero_temporada ? parseInt(numero_temporada, 10) : 1;

      let idTemporada = null;
      const tempRes = await client.query(
        `
          SELECT id_temporada
          FROM temporada
          WHERE id_serie = $1
            AND numero_temporada = $2
          LIMIT 1
        `,
        [idSerie, numTemp]
      );

      if (tempRes.rows.length) {
        idTemporada = tempRes.rows[0].id_temporada;
      } else {
        idTemporada = await nextId(client, 'temporada', 'id_temporada');

        await client.query(
          `
            INSERT INTO temporada (
              id_temporada,
              id_serie,
              numero_temporada,
              anio_lanzamiento
            ) VALUES ($1, $2, $3, $4)
          `,
          [
            idTemporada,
            idSerie,
            numTemp,
            anio_lanzamiento_temp ? parseInt(anio_lanzamiento_temp, 10) : null,
          ]
        );
      }

      const idEpisodio = await nextId(client, 'episodio', 'id_episodio');
      const seasonFolder = `Season ${numTemp}`;
      const relPath = path.relative(
        process.cwd(),
        path.join(seriesDir, tituloSerie, seasonFolder, req.file.originalname)
      );

      await client.query(
        `
          INSERT INTO episodio (
            id_episodio,
            id_temporada,
            titulo,
            numero_episodio,
            duracion_minutos,
            sinopsis,
            url_video
          ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        `,
        [
          idEpisodio,
          idTemporada,
          episodio_titulo.trim(),
          numero_episodio ? parseInt(numero_episodio, 10) : null,
          duracion_minutos ? parseInt(duracion_minutos, 10) : null,
          episodio_sinopsis || null,
          relPath,
        ]
      );

      if (generos_ids) {
        const idsArray = Array.isArray(generos_ids)
          ? generos_ids
          : generos_ids.split(',').map(s => s.trim()).filter(Boolean);

        for (const gid of idsArray) {
          const idGenero = parseInt(gid, 10);
          const esPrincipal =
            genero_principal_id &&
            parseInt(genero_principal_id, 10) === idGenero;

          const existeRelacion = await client.query(
            `
              SELECT 1
              FROM episodio_genero
              WHERE id_episodio = $1
                AND id_genero = $2
              LIMIT 1
            `,
            [idEpisodio, idGenero]
          );

          if (!existeRelacion.rows.length) {
            await client.query(
              `
                INSERT INTO episodio_genero (id_episodio, id_genero, genero_principal)
                VALUES ($1, $2, $3)
              `,
              [idEpisodio, idGenero, esPrincipal ? 'PRINCIPAL' : 'SECUNDARIO']
            );
          }
        }
      }

      if (participantes_text) {
        const lineas = participantes_text
          .split('\n')
          .map(l => l.trim())
          .filter(Boolean);

        for (const linea of lineas) {
          const partes = linea.split('|').map(s => s.trim());

          const nombre = partes[0] || null;
          const rol = partes[1] || null;
          const paisOrigen = partes[2] || null;
          const fechaNacimiento = partes[3] || null;

          if (!nombre) continue;

          const idParticipante = await getOrCreateParticipante(
            client,
            nombre,
            paisOrigen,
            fechaNacimiento
          );

          await insertParticipanteEpisodioIfNotExists(
            client,
            idParticipante,
            idEpisodio,
            rol
          );
        }
      }

      await client.query('COMMIT');

      return res.status(201).json({
        message: 'Episodio de serie subido y registrado correctamente',
        id_serie: idSerie,
        id_temporada: idTemporada,
        id_episodio: idEpisodio,
        url_video: relPath,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error upload-series-episode:', err);
      return res.status(500).json({
        message: 'Error subiendo episodio de serie',
        error: err.message,
      });
    } finally {
      client.release();
    }
  }
);

module.exports = router;*/

const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const pool = require('../config/db');
const { authMiddleware, adminMiddleware } = require('../middleware/authMiddleware');
const { nextId } = require('../utils/ids');

const BASE_MEDIA = process.env.BASE_MEDIA_PATH || path.join(__dirname, '..', 'media');

const moviesDir = path.join(BASE_MEDIA, 'peliculas');
const seriesDir = path.join(BASE_MEDIA, 'series');

if (!fs.existsSync(moviesDir)) {
  fs.mkdirSync(moviesDir, { recursive: true });
}

if (!fs.existsSync(seriesDir)) {
  fs.mkdirSync(seriesDir, { recursive: true });
}

function sanitizeName(text) {
  return String(text || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, ' ');
}

function parseOptionalInt(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? null : n;
}

function normalizeGenreIds(value) {
  if (!value) return [];
  const raw = Array.isArray(value) ? value : String(value).split(',');
  return [...new Set(
    raw
      .map(v => parseInt(String(v).trim(), 10))
      .filter(v => !Number.isNaN(v))
  )];
}

async function getOrCreateDistribuidor(client, distribuidorId, distribuidorNuevo) {
  if (distribuidorId && String(distribuidorId).trim() !== '') {
    return parseInt(distribuidorId, 10);
  }

  if (distribuidorNuevo && distribuidorNuevo.trim()) {
    const nombre = distribuidorNuevo.trim();

    const existente = await client.query(
      `
        SELECT id_distribuidor
        FROM distribuidor
        WHERE LOWER(TRIM(nombre)) = LOWER(TRIM($1))
        LIMIT 1
      `,
      [nombre]
    );

    if (existente.rows.length) {
      return existente.rows[0].id_distribuidor;
    }

    const idDistribuidor = await nextId(client, 'distribuidor', 'id_distribuidor');

    await client.query(
      `
        INSERT INTO distribuidor (id_distribuidor, nombre)
        VALUES ($1, $2)
      `,
      [idDistribuidor, nombre]
    );

    return idDistribuidor;
  }

  return null;
}

async function getOrCreateParticipante(client, nombre, paisOrigen = null, fechaNacimiento = null) {
  const existente = await client.query(
    `
      SELECT id_participante
      FROM participante
      WHERE LOWER(TRIM(nombre_participante)) = LOWER(TRIM($1))
      LIMIT 1
    `,
    [nombre]
  );

  if (existente.rows.length) {
    return existente.rows[0].id_participante;
  }

  const idParticipante = await nextId(client, 'participante', 'id_participante');

  await client.query(
    `
      INSERT INTO participante (
        id_participante,
        nombre_participante,
        pais_origen,
        fecha_nacimiento
      ) VALUES ($1, $2, $3, $4)
    `,
    [idParticipante, nombre, paisOrigen, fechaNacimiento]
  );

  return idParticipante;
}

async function insertParticipantePeliculaIfNotExists(client, idParticipante, idPelicula, rol) {
  const existe = await client.query(
    `
      SELECT 1
      FROM participante_pelicula
      WHERE id_participante = $1
        AND id_pelicula = $2
        AND COALESCE(LOWER(rol), '') = COALESCE(LOWER($3), '')
      LIMIT 1
    `,
    [idParticipante, idPelicula, rol || null]
  );

  if (!existe.rows.length) {
    await client.query(
      `
        INSERT INTO participante_pelicula (id_participante, id_pelicula, rol)
        VALUES ($1, $2, $3)
      `,
      [idParticipante, idPelicula, rol || null]
    );
  }
}

async function insertParticipanteEpisodioIfNotExists(client, idParticipante, idEpisodio, rol) {
  const existe = await client.query(
    `
      SELECT 1
      FROM participante_episodio
      WHERE id_participante = $1
        AND id_episodio = $2
        AND COALESCE(LOWER(rol), '') = COALESCE(LOWER($3), '')
      LIMIT 1
    `,
    [idParticipante, idEpisodio, rol || null]
  );

  if (!existe.rows.length) {
    await client.query(
      `
        INSERT INTO participante_episodio (id_participante, id_episodio, rol)
        VALUES ($1, $2, $3)
      `,
      [idParticipante, idEpisodio, rol || null]
    );
  }
}

const storageMovies = multer.diskStorage({
  destination: (req, file, cb) => {
    try {
      const titulo = sanitizeName(req.body.titulo);
      const anio = sanitizeName(req.body.anio);
      const folderName = anio ? `${titulo} (${anio})` : titulo;
      const dest = path.join(moviesDir, folderName);

      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    cb(null, 'movie.mp4');
  },
});

const uploadMovie = multer({
  storage: storageMovies,
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.mp4') {
      return cb(new Error('Solo se permiten archivos .mp4'));
    }
    cb(null, true);
  },
});

const storageSeries = multer.diskStorage({
  destination: (req, file, cb) => {
    try {
      const serieTitulo = sanitizeName(req.body.serietitulo || req.body.serie_titulo || '');
      const serieId = sanitizeName(req.body.serieid || req.body.serie_id || '');
      const numeroTemporada = sanitizeName(req.body.numerotemporada || req.body.numero_temporada || '1');

      const fallbackSerieFolder = serieTitulo || `serie_${serieId || 'sin_id'}`;
      const seasonFolder = `Season ${numeroTemporada}`;
      const dest = path.join(seriesDir, fallbackSerieFolder, seasonFolder);

      fs.mkdirSync(dest, { recursive: true });
      cb(null, dest);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    const numTemp = String(req.body.numerotemporada || req.body.numero_temporada || 1).padStart(2, '0');
    const numEp = String(req.body.numeroepisodio || req.body.numero_episodio || 1).padStart(2, '0');
    cb(null, `S${numTemp}E${numEp}.mp4`);
  },
});

const uploadSeries = multer({
  storage: storageSeries,
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext !== '.mp4') {
      return cb(new Error('Solo se permiten archivos .mp4'));
    }
    cb(null, true);
  },
});

router.post(
  '/upload-movie',
  authMiddleware,
  adminMiddleware,
  uploadMovie.single('file'),
  async (req, res) => {
    const client = await pool.connect();

    try {
      const titulo = req.body.titulo;
      const anio = req.body.anio;
      const sinopsis = req.body.sinopsis;
      const duracionMinutos = req.body.duracionminutos || req.body.duracion_minutos;
      const clasificacion = req.body.clasificacion;
      const idioma = req.body.idioma;
      const distribuidorId = req.body.distribuidorid || req.body.distribuidor_id;
      const distribuidorNuevo = req.body.distribuidornuevo || req.body.distribuidor_nuevo;
      const generosIds = req.body.generos_ids;
      const generoPrincipalId = req.body.genero_principal_id;
      const participantesText = req.body.participantestext || req.body.participantes_text;

      if (!req.file) {
        return res.status(400).json({ message: 'Archivo de video requerido' });
      }

      if (!titulo || !titulo.trim()) {
        return res.status(400).json({ message: 'Título requerido' });
      }

      await client.query('BEGIN');

      const idDistribuidor = await getOrCreateDistribuidor(client, distribuidorId, distribuidorNuevo);
      const idPelicula = await nextId(client, 'pelicula', 'id_pelicula');

      const safeTitle = sanitizeName(titulo);
      const safeYear = sanitizeName(anio);
      const folderName = safeYear ? `${safeTitle} (${safeYear})` : safeTitle;
      const relPath = path.join('peliculas', folderName, 'movie.mp4').replace(/\\/g, '/');

      await client.query(
        `
          INSERT INTO pelicula (
            id_pelicula,
            id_distribuidor,
            titulo,
            sinopsis,
            anio_estreno,
            duracion_minutos,
            clasificacion_edad,
            idioma_original,
            url_video
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `,
        [
          idPelicula,
          idDistribuidor,
          titulo.trim(),
          sinopsis || null,
          parseOptionalInt(anio),
          parseOptionalInt(duracionMinutos),
          clasificacion || null,
          idioma || null,
          relPath,
        ]
      );

      const idsGenero = normalizeGenreIds(generosIds);
      const idGeneroPrincipal = parseOptionalInt(generoPrincipalId);

      for (const idGenero of idsGenero) {
        const existeRelacion = await client.query(
          `
            SELECT 1
            FROM pelicula_genero
            WHERE id_pelicula = $1
              AND id_genero = $2
            LIMIT 1
          `,
          [idPelicula, idGenero]
        );

        if (!existeRelacion.rows.length) {
          await client.query(
            `
              INSERT INTO pelicula_genero (id_pelicula, id_genero, genero_principal)
              VALUES ($1, $2, $3)
            `,
            [idPelicula, idGenero, idGeneroPrincipal === idGenero ? 'PRINCIPAL' : 'SECUNDARIO']
          );
        }
      }

      if (participantesText) {
        const lineas = participantesText
          .split('\n')
          .map(l => l.trim())
          .filter(Boolean);

        for (const linea of lineas) {
          const partes = linea.split('|').map(s => s.trim());

          const nombre = partes[0] || null;
          const rol = partes[1] || null;
          const paisOrigen = partes[2] || null;
          const fechaNacimiento = partes[3] || null;

          if (!nombre) continue;

          const idParticipante = await getOrCreateParticipante(
            client,
            nombre,
            paisOrigen,
            fechaNacimiento
          );

          await insertParticipantePeliculaIfNotExists(
            client,
            idParticipante,
            idPelicula,
            rol
          );
        }
      }

      await client.query('COMMIT');

      return res.status(201).json({
        message: 'Película subida y registrada correctamente',
        id_pelicula: idPelicula,
        url_video: relPath,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error upload-movie:', err);
      return res.status(500).json({
        message: 'Error subiendo película',
        error: err.message,
      });
    } finally {
      client.release();
    }
  }
);

router.post(
  '/upload-series-episode',
  authMiddleware,
  adminMiddleware,
  uploadSeries.single('file'),
  async (req, res) => {
    const client = await pool.connect();

    try {
      const serieIdRaw = req.body.serieid || req.body.serie_id;
      const serieTituloRaw = req.body.serietitulo || req.body.serie_titulo;
      const serieSinopsis = req.body.seriesinopsis || req.body.serie_sinopsis;
      const serieAnioInicio = req.body.serieanioinicio || req.body.serie_anio_inicio;
      const serieNumeroTemporadas = req.body.serienumerotemporadas || req.body.serie_numero_temporadas;
      const serieClasificacion = req.body.serieclasificacion || req.body.serie_clasificacion;
      const serieEstado = req.body.serieestado || req.body.serie_estado;

      const distribuidorId = req.body.distribuidorid || req.body.distribuidor_id;
      const distribuidorNuevo = req.body.distribuidornuevo || req.body.distribuidor_nuevo;

      const numeroTemporadaRaw = req.body.numerotemporada || req.body.numero_temporada;
      const anioLanzamientoTemp = req.body.aniolanzamientotemp || req.body.anio_lanzamiento_temp;

      const episodioTitulo = req.body.episodiotitulo || req.body.episodio_titulo;
      const numeroEpisodioRaw = req.body.numeroepisodio || req.body.numero_episodio;
      const duracionMinutos = req.body.duracionminutos || req.body.duracion_minutos;
      const episodioSinopsis = req.body.episodiosinopsis || req.body.episodio_sinopsis;

      const generosIds = req.body.generos_ids;
      const generoPrincipalId = req.body.genero_principal_id;
      const participantesText = req.body.participantestext || req.body.participantes_text;

      if (!req.file) {
        return res.status(400).json({ message: 'Archivo de video requerido' });
      }

      if (!episodioTitulo || !episodioTitulo.trim()) {
        return res.status(400).json({ message: 'Título del episodio requerido' });
      }

      await client.query('BEGIN');

      const idDistribuidor = await getOrCreateDistribuidor(client, distribuidorId, distribuidorNuevo);

      let idSerie = null;
      let tituloSerie = null;

      if (serieIdRaw && String(serieIdRaw).trim() !== '') {
        idSerie = parseInt(serieIdRaw, 10);

        const serieExistente = await client.query(
          `
            SELECT id_serie, titulo
            FROM serie
            WHERE id_serie = $1
            LIMIT 1
          `,
          [idSerie]
        );

        if (!serieExistente.rows.length) {
          throw new Error('La serie seleccionada no existe');
        }

        tituloSerie = serieExistente.rows[0].titulo;
      } else {
        const serieTitulo = sanitizeName(serieTituloRaw);

        if (!serieTitulo) {
          throw new Error('Debe indicar una serie existente o el título de una nueva');
        }

        const serieExistentePorNombre = await client.query(
          `
            SELECT id_serie, titulo
            FROM serie
            WHERE LOWER(TRIM(titulo)) = LOWER(TRIM($1))
            LIMIT 1
          `,
          [serieTitulo]
        );

        if (serieExistentePorNombre.rows.length) {
          idSerie = serieExistentePorNombre.rows[0].id_serie;
          tituloSerie = serieExistentePorNombre.rows[0].titulo;
        } else {
          idSerie = await nextId(client, 'serie', 'id_serie');
          tituloSerie = serieTitulo;

          await client.query(
            `
              INSERT INTO serie (
                id_serie,
                id_distribuidor,
                titulo,
                sinopsis,
                anio_inicio_emision,
                numero_temporadas,
                clasificacion_edad,
                estado_serie
              ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            `,
            [
              idSerie,
              idDistribuidor,
              tituloSerie,
              serieSinopsis || null,
              parseOptionalInt(serieAnioInicio),
              parseOptionalInt(serieNumeroTemporadas) || 1,
              serieClasificacion || null,
              serieEstado || 'ENEMISION',
            ]
          );
        }
      }

      const numTemp = parseOptionalInt(numeroTemporadaRaw) || 1;

      let idTemporada = null;

      const tempRes = await client.query(
        `
          SELECT id_temporada
          FROM temporada
          WHERE id_serie = $1
            AND numero_temporada = $2
          LIMIT 1
        `,
        [idSerie, numTemp]
      );

      if (tempRes.rows.length) {
        idTemporada = tempRes.rows[0].id_temporada;
      } else {
        idTemporada = await nextId(client, 'temporada', 'id_temporada');

        await client.query(
          `
            INSERT INTO temporada (
              id_temporada,
              id_serie,
              numero_temporada,
              anio_lanzamiento
            ) VALUES ($1, $2, $3, $4)
          `,
          [
            idTemporada,
            idSerie,
            numTemp,
            parseOptionalInt(anioLanzamientoTemp),
          ]
        );
      }

      const numeroEpisodio = parseOptionalInt(numeroEpisodioRaw) || 1;

      const episodioExistente = await client.query(
        `
          SELECT id_episodio
          FROM episodio
          WHERE id_temporada = $1
            AND numero_episodio = $2
          LIMIT 1
        `,
        [idTemporada, numeroEpisodio]
      );

      if (episodioExistente.rows.length) {
        throw new Error('Ya existe un episodio con ese número en la temporada indicada');
      }

      const idEpisodio = await nextId(client, 'episodio', 'id_episodio');
      const seasonFolder = `Season ${numTemp}`;
      const fileName = `S${String(numTemp).padStart(2, '0')}E${String(numeroEpisodio).padStart(2, '0')}.mp4`;
      const relPath = path.join('series', tituloSerie, seasonFolder, fileName).replace(/\\/g, '/');

      await client.query(
        `
          INSERT INTO episodio (
            id_episodio,
            id_temporada,
            titulo,
            numero_episodio,
            duracion_minutos,
            sinopsis,
            url_video
          ) VALUES ($1, $2, $3, $4, $5, $6, $7)
        `,
        [
          idEpisodio,
          idTemporada,
          episodioTitulo.trim(),
          numeroEpisodio,
          parseOptionalInt(duracionMinutos),
          episodioSinopsis || null,
          relPath,
        ]
      );

      const idsGenero = normalizeGenreIds(generosIds);
      const idGeneroPrincipal = parseOptionalInt(generoPrincipalId);

      for (const idGenero of idsGenero) {
        const existeRelacion = await client.query(
          `
            SELECT 1
            FROM episodio_genero
            WHERE id_episodio = $1
              AND id_genero = $2
            LIMIT 1
          `,
          [idEpisodio, idGenero]
        );

        if (!existeRelacion.rows.length) {
          await client.query(
            `
              INSERT INTO episodio_genero (id_episodio, id_genero, genero_principal)
              VALUES ($1, $2, $3)
            `,
            [idEpisodio, idGenero, idGeneroPrincipal === idGenero ? 'PRINCIPAL' : 'SECUNDARIO']
          );
        }
      }

      if (participantesText) {
        const lineas = participantesText
          .split('\n')
          .map(l => l.trim())
          .filter(Boolean);

        for (const linea of lineas) {
          const partes = linea.split('|').map(s => s.trim());

          const nombre = partes[0] || null;
          const rol = partes[1] || null;
          const paisOrigen = partes[2] || null;
          const fechaNacimiento = partes[3] || null;

          if (!nombre) continue;

          const idParticipante = await getOrCreateParticipante(
            client,
            nombre,
            paisOrigen,
            fechaNacimiento
          );

          await insertParticipanteEpisodioIfNotExists(
            client,
            idParticipante,
            idEpisodio,
            rol
          );
        }
      }

      await client.query('COMMIT');

      return res.status(201).json({
        message: 'Episodio de serie subido y registrado correctamente',
        id_serie: idSerie,
        id_temporada: idTemporada,
        id_episodio: idEpisodio,
        url_video: relPath,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Error upload-series-episode:', err);
      return res.status(500).json({
        message: 'Error subiendo episodio de serie',
        error: err.message,
      });
    } finally {
      client.release();
    }
  }
);

module.exports = router;