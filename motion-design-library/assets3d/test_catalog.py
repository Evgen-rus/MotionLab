import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import build
from catalog import search
from gallery import listing
from library import contained


class LibraryTest(unittest.TestCase):
    def test_filtered_search_and_safe_markup(self):
        with closing(sqlite3.connect(':memory:')) as db:
            db.row_factory = sqlite3.Row
            db.executescript(build.SCHEMA)
            for i in range(6):
                build.record(db, (f'local-{i}','custom','Copper windmill <study>','Rotor on a tower','industry',
                             'low-poly','scene',1,'custom','test.html',None,'test.png',None,None,'','','license','1'),
                             'rotation turning blades')
            results = search(db,'blade','scene','industry','low-poly','1',2)
            self.assertEqual(len(results),2)
            self.assertEqual(set(results[0]),{'id','title','description','kind','path'})
            self.assertEqual(search(db,'blade',animated='0'),[])
            self.assertIn(b'&lt;study&gt;',listing(db,{'q':'windmill'}))

    def test_local_import_and_containment(self):
        with tempfile.TemporaryDirectory() as tmp, closing(sqlite3.connect(':memory:')) as db:
            db.row_factory = sqlite3.Row
            root = Path(tmp)
            folder = root / 'custom/local-conveyor'
            folder.mkdir(parents=True)
            for name in ('scene.html','preview.png','LICENSE.txt'):
                (folder/name).write_text('fixture')
            manifest = {'source':'scene.html','preview':'preview.png','license':'LICENSE.txt','category':'factory',
                        'description':'a conveyor belt','title':'Warehouse'}
            (folder/'asset.json').write_text(json.dumps(manifest))
            db.executescript(build.SCHEMA)
            with patch.object(build,'ROOT',root):
                build.import_custom(db)
            self.assertEqual(search(db,'conveyor')[0]['id'],'local-conveyor')
            outside=root/'elsewhere.html'
            outside.write_text('fixture')
            with self.assertRaises(ValueError):
                contained(folder,outside)

    def test_source_is_inert_and_common_runtime_is_local(self):
        self.assertIsNone(build.CHECKS['dynamic-code'].search('button.onclick = function() {}'))
        self.assertIsNotNone(build.CHECKS['dynamic-code'].search('Function('))
        url='https://cdnjs.cloudflare.com/ajax/libs/three.js/0.160.0/three.module.min.js'
        output=build.localize('<html><script src="'+url+'"></script></html>',build.ROOT/'assets/collection')
        self.assertTrue(output.startswith('<meta http-equiv="Content-Security-Policy"'))
        self.assertIn("default-src 'none'",output)
        self.assertIn('../../runtime/node_modules/three/build/three.module.min.js',output)
        self.assertNotIn(url,output)


if __name__ == '__main__':
    unittest.main()
